// The profile store (spec section 2.4). It keeps every profile in the app
// database, so the state is shared and durable and no replica holds it in
// memory (instance-agnostic). create, get, list and filter, update, clone,
// export and remove each read or write the database, as do the tags, the status
// list and the trash state of organisation spec 2.2. The device binding and the
// noise seeds are set at creation and never change, so the device is immutable
// and a clone is a new identity.

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { newId, newSeeds } from "./ids.ts";
import { openDatabase, type Db } from "./db.ts";
import { insertProfileRow, PROFILE_COLUMNS, rowToProfile, type ProfileRow } from "./rowMapper.ts";
import { createGroup, defaultGroupId, listGroups, removeGroup, renameGroup, setGroupDefault } from "./groups.ts";
import {
  assignTag,
  checkTagIds,
  copyProfileTags,
  createTag,
  listTags,
  removeTag,
  tagsByProfile,
  updateTag,
  writeProfileTags,
} from "./tags.ts";
import {
  createStatus,
  firstStatusId,
  listStatuses,
  removeStatus,
  reorderStatuses,
  requireStatusId,
  updateStatus,
} from "./statuses.ts";
import { writeProfileArchive } from "./archive/archiveWriter.ts";
import { ProfileNotFoundError } from "./errors.ts";
import type {
  BrowserProfile,
  CloneOverrides,
  ExportProfileInput,
  CreateGroupInput,
  CreateProfileInput,
  CreateStatusInput,
  CreateTagInput,
  ProfileFilter,
  ProfileGroup,
  ProfileStore,
  StatusRecord,
  TagAssignMode,
  TagRecord,
  UpdateProfileInput,
  UpdateStatusInput,
  UpdateTagInput,
} from "./index.ts";

export interface ProfileStoreOptions {
  db: Db;
  // The directory that holds every profile's user-data-dir.
  dataRoot: string;
}

// Map one UpdateProfileInput field to its column and value. geoOverride fills
// two columns. A field absent from the patch is skipped by the caller.
function updateAssignments(patch: UpdateProfileInput): Array<[string, unknown]> {
  const pairs: Array<[string, unknown]> = [];
  if ("name" in patch) pairs.push(["name", patch.name]);
  if ("groupId" in patch) pairs.push(["group_id", patch.groupId]);
  if ("color" in patch) pairs.push(["color", patch.color]);
  if ("notes" in patch) pairs.push(["notes", patch.notes]);
  if ("status" in patch) pairs.push(["status_id", patch.status]);
  if ("proxyId" in patch) pairs.push(["proxy_id", patch.proxyId]);
  if ("timezoneOverride" in patch) pairs.push(["timezone_override", patch.timezoneOverride]);
  if ("geoOverride" in patch) {
    pairs.push(["geo_override_lat", patch.geoOverride?.lat ?? null]);
    pairs.push(["geo_override_lon", patch.geoOverride?.lon ?? null]);
  }
  if ("lastLaunchedAt" in patch) pairs.push(["last_launched_at", patch.lastLaunchedAt]);
  if ("lastProxyCheckAt" in patch) pairs.push(["last_proxy_check_at", patch.lastProxyCheckAt]);
  if ("lastSelfTestScore" in patch) pairs.push(["last_self_test_score", patch.lastSelfTestScore]);
  return pairs;
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export class SqliteProfileStore implements ProfileStore {
  private readonly db: Db;
  private readonly dataRoot: string;

  constructor(options: ProfileStoreOptions) {
    this.db = options.db;
    this.dataRoot = options.dataRoot;
  }

  async create(input: CreateProfileInput): Promise<BrowserProfile> {
    const id = newId();
    const statusId = input.status === undefined ? firstStatusId(this.db) : requireStatusId(this.db, input.status);
    const tagIds = checkTagIds(this.db, id, input.tagIds ?? []);
    // No chosen group routes the profile to the default group (default-group
    // spec D3). An explicit groupId wins; with no default, the profile has none.
    const groupId = input.groupId ?? defaultGroupId(this.db) ?? undefined;
    const userDataDir = this.userDataDirFor(id);
    await mkdir(userDataDir, { recursive: true });
    this.db.transaction(() => {
      insertProfileRow(this.db, {
        id,
        name: input.name,
        status: statusId,
        deviceProfileId: input.deviceProfileId,
        userDataDir,
        seeds: newSeeds(),
        createdAt: new Date().toISOString(),
        groupId,
        color: input.color,
        notes: input.notes,
        proxyId: input.proxyId,
        ephemeral: input.ephemeral === true ? true : undefined,
      });
      writeProfileTags(this.db, id, tagIds);
    })();
    return this.getOrThrow(id);
  }

  async get(id: string): Promise<BrowserProfile | null> {
    const row = this.readRow(id);
    return row ? this.toProfile(row) : null;
  }

  async list(filter: ProfileFilter = {}): Promise<BrowserProfile[]> {
    const clauses: string[] = [];
    const params: Record<string, unknown> = {};
    if (filter.groupId !== undefined) {
      clauses.push("group_id = @group_id");
      params.group_id = filter.groupId;
    }
    if (filter.status !== undefined) {
      clauses.push("status_id = @status_id");
      params.status_id = filter.status;
    }
    clauses.push(filter.trashed === true ? "deleted_at IS NOT NULL" : "deleted_at IS NULL");
    if (filter.ephemeral !== undefined) {
      clauses.push("ephemeral = @ephemeral");
      params.ephemeral = filter.ephemeral ? 1 : 0;
    }
    if (filter.search !== undefined && filter.search !== "") {
      clauses.push("name LIKE @search ESCAPE '\\'");
      params.search = `%${escapeLike(filter.search)}%`;
    }
    const where = clauses.join(" AND ");
    const rows = this.db
      .prepare(`SELECT ${PROFILE_COLUMNS} FROM profiles WHERE ${where} ORDER BY created_at DESC, rowid DESC`)
      .all(params) as ProfileRow[];
    const tags = tagsByProfile(this.db);
    return rows.map((row) => rowToProfile(row, tags.get(row.id)));
  }

  async update(id: string, patch: UpdateProfileInput): Promise<BrowserProfile> {
    if (!this.readRow(id)) throw new ProfileNotFoundError(id);
    if (patch.status !== undefined) requireStatusId(this.db, patch.status);
    const tagIds = patch.tagIds === undefined ? undefined : checkTagIds(this.db, id, patch.tagIds);
    const pairs = updateAssignments(patch);
    const setClause = pairs.map(([column]) => `${column} = @${column}`).join(", ");
    const params: Record<string, unknown> = { id };
    for (const [column, value] of pairs) params[column] = value;
    this.db.transaction(() => {
      if (pairs.length > 0) this.db.prepare(`UPDATE profiles SET ${setClause} WHERE id = @id`).run(params);
      if (tagIds !== undefined) writeProfileTags(this.db, id, tagIds);
    })();
    return this.getOrThrow(id);
  }

  async clone(id: string, overrides: CloneOverrides = {}): Promise<BrowserProfile> {
    const source = this.readRow(id);
    if (!source) throw new ProfileNotFoundError(id);
    const cloneId = newId();
    const userDataDir = this.userDataDirFor(cloneId);
    await mkdir(userDataDir, { recursive: true });
    this.db.transaction(() => {
      insertProfileRow(this.db, {
        ...rowToProfile(source),
        id: cloneId,
        name: overrides.name ?? `${source.name} copy`,
        status: firstStatusId(this.db),
        userDataDir,
        seeds: newSeeds(),
        createdAt: new Date().toISOString(),
        // A clone is a profile the user chose to keep, so it is never ephemeral, and it starts with no history.
        ephemeral: undefined,
        lastLaunchedAt: undefined,
        lastProxyCheckAt: undefined,
        lastSelfTestScore: undefined,
      });
      copyProfileTags(this.db, id, cloneId);
      // The extension choices carry over and the extension data does not
      // (profile-extensions spec D10). A purge-only row has no choice to copy.
      this.db
        .prepare(
          `INSERT INTO profile_extensions (profile_id, extension_id, state, purge_pending, data_removed_at)
           SELECT ?, extension_id, state, 0, NULL FROM profile_extensions
           WHERE profile_id = ? AND state IS NOT NULL`,
        )
        .run(cloneId, id);
    })();
    return this.getOrThrow(cloneId);
  }

  async remove(id: string): Promise<void> {
    const row = this.readRow(id);
    if (!row) throw new ProfileNotFoundError(id);
    await rm(row.user_data_dir, { recursive: true, force: true });
    this.db.prepare("DELETE FROM profiles WHERE id = ?").run(id);
  }

  async exportProfile(id: string, destPath: string, input: ExportProfileInput): Promise<string> {
    const row = this.readRow(id);
    if (!row) throw new ProfileNotFoundError(id);
    const { key, manifest, secrets, cookies, extensions, sourceDir, onProgress } = input;
    await writeProfileArchive(
      { manifest, secrets, cookies, userDataDir: sourceDir ?? row.user_data_dir, ...(extensions ? { extensions } : {}) },
      key,
      destPath,
      onProgress ? { onProgress } : {},
    );
    return destPath;
  }

  async createGroup(input: CreateGroupInput): Promise<ProfileGroup> {
    return createGroup(this.db, input);
  }

  async listGroups(): Promise<ProfileGroup[]> {
    return listGroups(this.db);
  }

  async setGroupDefault(id: string, isDefault: boolean): Promise<ProfileGroup> {
    return setGroupDefault(this.db, id, isDefault);
  }

  async renameGroup(id: string, name: string): Promise<ProfileGroup> {
    return renameGroup(this.db, id, name);
  }

  async removeGroup(id: string): Promise<void> {
    removeGroup(this.db, id);
  }

  async listTags(): Promise<TagRecord[]> {
    return listTags(this.db);
  }

  async createTag(input: CreateTagInput): Promise<TagRecord> {
    return createTag(this.db, input);
  }

  async updateTag(id: string, patch: UpdateTagInput): Promise<TagRecord> {
    return updateTag(this.db, id, patch);
  }

  async removeTag(id: string): Promise<void> {
    removeTag(this.db, id);
  }

  async setProfileTags(profileId: string, tagIds: string[]): Promise<BrowserProfile> {
    return this.update(profileId, { tagIds });
  }

  async assignTag(tagId: string, profileIds: string[], mode: TagAssignMode): Promise<number> {
    return assignTag(this.db, tagId, profileIds, mode);
  }

  async listStatuses(): Promise<StatusRecord[]> {
    return listStatuses(this.db);
  }

  async createStatus(input: CreateStatusInput): Promise<StatusRecord> {
    return createStatus(this.db, input);
  }

  async updateStatus(id: string, patch: UpdateStatusInput): Promise<StatusRecord> {
    return updateStatus(this.db, id, patch);
  }

  async reorderStatuses(ids: string[]): Promise<StatusRecord[]> {
    return reorderStatuses(this.db, ids);
  }

  async removeStatus(id: string, replaceWith?: string): Promise<void> {
    removeStatus(this.db, id, replaceWith);
  }

  async setDeletedAt(id: string, deletedAt: string | null): Promise<BrowserProfile> {
    const result = this.db.prepare("UPDATE profiles SET deleted_at = ? WHERE id = ?").run(deletedAt, id);
    if (result.changes === 0) throw new ProfileNotFoundError(id);
    return this.getOrThrow(id);
  }

  private toProfile(row: ProfileRow): BrowserProfile {
    return rowToProfile(row, tagsByProfile(this.db, row.id).get(row.id));
  }

  private userDataDirFor(id: string): string {
    return join(this.dataRoot, "user-data", id);
  }

  private readRow(id: string): ProfileRow | undefined {
    return this.db.prepare(`SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = ?`).get(id) as
      | ProfileRow
      | undefined;
  }

  private getOrThrow(id: string): BrowserProfile {
    const row = this.readRow(id);
    if (!row) throw new ProfileNotFoundError(id);
    return this.toProfile(row);
  }
}

export function createProfileStore(options: { dbPath: string; dataRoot: string }): SqliteProfileStore {
  return new SqliteProfileStore({ db: openDatabase(options.dbPath), dataRoot: options.dataRoot });
}
