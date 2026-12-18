// The local team tables of app.db (team-sharing spec 2.3, 2.7, 2.8, 3.1):
// team_profiles holds the binding and sync state of each team profile,
// team_sessions one row per running team engine for the orphan reaper, and
// team_cache the last server profile list under the key 'profiles'. It also
// writes a profiles row with a fixed id and seeds for a profile that arrives
// from the server (D17), which the profile store cannot do.

import type { Db } from "@antidetect/profiles";
import type { ConflictView, LockKind, SyncState, TeamProfileState } from "@antidetect/contracts";

export interface TeamProfileRow {
  profileId: string;
  teamGroupId: string;
  localRev: number;
  recordVersion: number;
  keyVersion: number;
  highestHeadRev: number;
  highestRecordVersion: number;
  syncState: SyncState;
  conflict: ConflictView | null;
  fence: number | null;
  lockKind: LockKind | null;
  checkoutUntil: string | null;
  uploadPendingSince: string | null;
}

interface RawTeamProfile {
  profile_id: string;
  team_group_id: string;
  local_rev: number;
  record_version: number;
  key_version: number;
  highest_head_rev: number;
  highest_record_version: number;
  sync_state: string;
  conflict_json: string | null;
  fence: number | null;
  lock_kind: string | null;
  checkout_until: string | null;
  upload_pending_since: string | null;
}

export interface TeamSessionRow {
  profileId: string;
  pid: number;
  socketPath: string | null;
  corePid: number;
  startedAt: string;
}

export interface CachedProfileList {
  cursor: string | null;
  profiles: Record<string, TeamProfileState>;
}

// The profiles columns a downloaded record fills (D17 keeps id and seeds).
export interface ProfileRowInput {
  id: string;
  name: string;
  groupId: string | null;
  color: string | null;
  notes: string | null;
  status: string;
  deviceProfileId: string;
  userDataDir: string;
  seeds: { canvas: string; audio: string; webgl: string; rects: string };
  timezoneOverride: string | null;
  geoOverride: { lat: number; lon: number } | null;
  createdAt: string;
}

function toRow(raw: RawTeamProfile): TeamProfileRow {
  return {
    profileId: raw.profile_id,
    teamGroupId: raw.team_group_id,
    localRev: raw.local_rev,
    recordVersion: raw.record_version,
    keyVersion: raw.key_version,
    highestHeadRev: raw.highest_head_rev,
    highestRecordVersion: raw.highest_record_version,
    syncState: raw.sync_state as SyncState,
    conflict: raw.conflict_json ? (JSON.parse(raw.conflict_json) as ConflictView) : null,
    fence: raw.fence,
    lockKind: raw.lock_kind as LockKind | null,
    checkoutUntil: raw.checkout_until,
    uploadPendingSince: raw.upload_pending_since,
  };
}

const COLUMN_OF: Record<keyof TeamProfileRow, string> = {
  profileId: "profile_id",
  teamGroupId: "team_group_id",
  localRev: "local_rev",
  recordVersion: "record_version",
  keyVersion: "key_version",
  highestHeadRev: "highest_head_rev",
  highestRecordVersion: "highest_record_version",
  syncState: "sync_state",
  conflict: "conflict_json",
  fence: "fence",
  lockKind: "lock_kind",
  checkoutUntil: "checkout_until",
  uploadPendingSince: "upload_pending_since",
};

function columnValue(key: keyof TeamProfileRow, value: unknown): unknown {
  if (key === "conflict") return value === null || value === undefined ? null : JSON.stringify(value);
  return value;
}

export class TeamProfileStore {
  constructor(readonly db: Db) {}

  get(profileId: string): TeamProfileRow | null {
    const raw = this.db.prepare("SELECT * FROM team_profiles WHERE profile_id = ?").get(profileId) as
      | RawTeamProfile
      | undefined;
    return raw ? toRow(raw) : null;
  }

  require(profileId: string): TeamProfileRow {
    const row = this.get(profileId);
    if (!row) throw new Error(`profile ${profileId} is not a team profile`);
    return row;
  }

  list(): TeamProfileRow[] {
    return (this.db.prepare("SELECT * FROM team_profiles").all() as RawTeamProfile[]).map(toRow);
  }

  insert(row: TeamProfileRow): void {
    const keys = Object.keys(COLUMN_OF) as (keyof TeamProfileRow)[];
    const columns = keys.map((key) => COLUMN_OF[key]);
    const params = Object.fromEntries(keys.map((key) => [COLUMN_OF[key], columnValue(key, row[key])]));
    this.db
      .prepare(`INSERT INTO team_profiles (${columns.join(", ")}) VALUES (${columns.map((c) => `@${c}`).join(", ")})`)
      .run(params);
  }

  update(profileId: string, patch: Partial<Omit<TeamProfileRow, "profileId">>): TeamProfileRow {
    const keys = Object.keys(patch) as (keyof TeamProfileRow)[];
    if (keys.length > 0) {
      const assignments = keys.map((key) => `${COLUMN_OF[key]} = @${COLUMN_OF[key]}`).join(", ");
      const params: Record<string, unknown> = { profile_id: profileId };
      for (const key of keys) params[COLUMN_OF[key]] = columnValue(key, (patch as Partial<TeamProfileRow>)[key]);
      this.db.prepare(`UPDATE team_profiles SET ${assignments} WHERE profile_id = @profile_id`).run(params);
    }
    return this.require(profileId);
  }

  remove(profileId: string): void {
    this.db.prepare("DELETE FROM team_profiles WHERE profile_id = ?").run(profileId);
  }

  putSession(row: TeamSessionRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO team_sessions (profile_id, pid, socket_path, core_pid, started_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(row.profileId, row.pid, row.socketPath, row.corePid, row.startedAt);
  }

  removeSession(profileId: string): void {
    this.db.prepare("DELETE FROM team_sessions WHERE profile_id = ?").run(profileId);
  }

  listSessions(): TeamSessionRow[] {
    const rows = this.db.prepare("SELECT * FROM team_sessions").all() as {
      profile_id: string;
      pid: number;
      socket_path: string | null;
      core_pid: number;
      started_at: string;
    }[];
    return rows.map((raw) => ({
      profileId: raw.profile_id,
      pid: raw.pid,
      socketPath: raw.socket_path,
      corePid: raw.core_pid,
      startedAt: raw.started_at,
    }));
  }

  cachedList(): CachedProfileList {
    const row = this.db.prepare("SELECT json FROM team_cache WHERE key = 'profiles'").get() as { json: string } | undefined;
    return row ? (JSON.parse(row.json) as CachedProfileList) : { cursor: null, profiles: {} };
  }

  cachedState(profileId: string): TeamProfileState | null {
    return this.cachedList().profiles[profileId] ?? null;
  }

  saveList(list: CachedProfileList): void {
    this.db
      .prepare("INSERT OR REPLACE INTO team_cache (key, json, updated_at) VALUES ('profiles', ?, ?)")
      .run(JSON.stringify(list), new Date().toISOString());
  }

  // Merges one server answer into the cached list, as a call answer does.
  cacheState(state: TeamProfileState): void {
    const list = this.cachedList();
    list.profiles[state.id] = state;
    this.saveList(list);
  }

  insertProfileRow(input: ProfileRowInput): void {
    this.db
      .prepare(
        `INSERT INTO profiles (
          id, name, group_id, color, notes, status, device_profile_id, proxy_id, user_data_dir,
          seed_canvas, seed_audio, seed_webgl, seed_rects, timezone_override,
          geo_override_lat, geo_override_lon, created_at, ephemeral
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        input.id,
        input.name,
        input.groupId,
        input.color,
        input.notes,
        input.status,
        input.deviceProfileId,
        input.userDataDir,
        input.seeds.canvas,
        input.seeds.audio,
        input.seeds.webgl,
        input.seeds.rects,
        input.timezoneOverride,
        input.geoOverride?.lat ?? null,
        input.geoOverride?.lon ?? null,
        input.createdAt,
      );
  }

  transaction<T>(work: () => T): T {
    return this.db.transaction(work)();
  }
}
