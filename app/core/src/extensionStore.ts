// The SQL of the extension library (profile-extensions spec 2.4, 2.9, 2.10).
// The tables are the shared state, so a second core process on the same
// database sees every change (instance-agnostic). An entry that Remove from
// library leaves with purge rows keeps its row with removed_at set; every
// reader of the library and of a launch set leaves such a row out, and a new
// add of the same id revives it (insert).

import type { Db } from "@antidetect/profiles";
import type { ExtensionSource } from "./extensionStager.ts";
import type { ManifestFacts } from "./extensionManifest.ts";

export type { ExtensionSource };
export type ProfileExtensionState = "on" | "off";

export interface ExtensionFacts {
  name: string;
  manifestVersion: number;
  minimumChromeVersion: string | null;
  permissions: string[];
  hostPermissions: string[];
  contentScriptMatches: string[];
  hasWebAccessibleResources: boolean;
  // Relative to the version folder.
  iconPath: string | null;
}

export function extensionFacts(facts: ManifestFacts): ExtensionFacts {
  return {
    name: facts.name,
    manifestVersion: facts.manifestVersion,
    minimumChromeVersion: facts.minimumChromeVersion,
    permissions: facts.permissions,
    hostPermissions: facts.hostPermissions,
    contentScriptMatches: facts.contentScriptMatches,
    hasWebAccessibleResources: facts.hasWebAccessibleResources,
    iconPath: facts.iconPath,
  };
}

export interface ExtensionRow extends ExtensionFacts {
  id: string;
  source: ExtensionSource;
  version: string;
  previousVersion: string | null;
  availableVersion: string | null;
  reviewPermissions: string[] | null;
  addedAt: string;
  updatedAt: string;
  lastCheckedAt: string | null;
  removedAt: string | null;
}

export interface ProfileExtensionRow {
  profileId: string;
  extensionId: string;
  // null: the row only carries a purge for a profile that follows its group.
  state: ProfileExtensionState | null;
  purgePending: boolean;
  dataRemovedAt: string | null;
}

export interface GroupExtensionRow {
  groupId: string;
  extensionId: string;
}

interface ExtensionDbRow {
  id: string;
  name: string;
  source: ExtensionSource;
  version: string;
  previous_version: string | null;
  available_version: string | null;
  review_permissions: string | null;
  manifest_version: number;
  minimum_chrome_version: string | null;
  permissions: string;
  host_permissions: string;
  content_script_matches: string;
  has_web_accessible_resources: number;
  icon_path: string | null;
  added_at: string;
  updated_at: string;
  last_checked_at: string | null;
  removed_at: string | null;
}

interface ProfileExtensionDbRow {
  profile_id: string;
  extension_id: string;
  state: ProfileExtensionState | null;
  purge_pending: number;
  data_removed_at: string | null;
}

function stringArray(text: string): string[] {
  const parsed = JSON.parse(text) as unknown;
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) {
    throw new Error(`an extensions column holds ${text}, which is not a JSON string array`);
  }
  return parsed;
}

function toRow(row: ExtensionDbRow): ExtensionRow {
  return {
    id: row.id,
    name: row.name,
    source: row.source,
    version: row.version,
    previousVersion: row.previous_version,
    availableVersion: row.available_version,
    reviewPermissions: row.review_permissions === null ? null : stringArray(row.review_permissions),
    manifestVersion: row.manifest_version,
    minimumChromeVersion: row.minimum_chrome_version,
    permissions: stringArray(row.permissions),
    hostPermissions: stringArray(row.host_permissions),
    contentScriptMatches: stringArray(row.content_script_matches),
    hasWebAccessibleResources: row.has_web_accessible_resources === 1,
    iconPath: row.icon_path,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    lastCheckedAt: row.last_checked_at,
    removedAt: row.removed_at,
  };
}

function toProfileRow(row: ProfileExtensionDbRow): ProfileExtensionRow {
  return {
    profileId: row.profile_id,
    extensionId: row.extension_id,
    state: row.state,
    purgePending: row.purge_pending === 1,
    dataRemovedAt: row.data_removed_at,
  };
}

function factColumns(facts: ExtensionFacts): Record<string, unknown> {
  return {
    name: facts.name,
    manifest_version: facts.manifestVersion,
    minimum_chrome_version: facts.minimumChromeVersion,
    permissions: JSON.stringify(facts.permissions),
    host_permissions: JSON.stringify(facts.hostPermissions),
    content_script_matches: JSON.stringify(facts.contentScriptMatches),
    has_web_accessible_resources: facts.hasWebAccessibleResources ? 1 : 0,
    icon_path: facts.iconPath,
  };
}

const LIVE = "removed_at IS NULL";

export class ExtensionStore {
  constructor(private readonly db: Db) {}

  list(): ExtensionRow[] {
    const rows = this.db.prepare(`SELECT * FROM extensions WHERE ${LIVE} ORDER BY name COLLATE NOCASE, id`).all();
    return (rows as ExtensionDbRow[]).map(toRow);
  }

  // Every row, a removed one included.
  get(id: string): ExtensionRow | null {
    const row = this.db.prepare("SELECT * FROM extensions WHERE id = ?").get(id) as ExtensionDbRow | undefined;
    return row ? toRow(row) : null;
  }

  // A removed entry with purges left comes back as a new entry. Its purge rows
  // stay, so each marked profile still clears the old data at its next launch,
  // before the engine loads any extension (spec 2.10). False when a live entry
  // holds the id; the statement decides it, so two core processes cannot both add.
  // The group rows and the All profiles row go in with the entry or not at all.
  insert(
    id: string,
    source: ExtensionSource,
    version: string,
    facts: ExtensionFacts,
    now: string,
    groupIds: readonly string[] = [],
    allProfiles = false,
  ): boolean {
    const write = this.db.transaction(() => {
      const added =
        this.db
          .prepare(
            `INSERT INTO extensions (id, source, version, name, manifest_version, minimum_chrome_version, permissions,
               host_permissions, content_script_matches, has_web_accessible_resources, icon_path, added_at, updated_at)
             VALUES (@id, @source, @version, @name, @manifest_version, @minimum_chrome_version, @permissions,
               @host_permissions, @content_script_matches, @has_web_accessible_resources, @icon_path, @now, @now)
             ON CONFLICT(id) DO UPDATE SET source = excluded.source, version = excluded.version, previous_version = NULL,
               available_version = NULL, review_permissions = NULL, name = excluded.name,
               manifest_version = excluded.manifest_version, minimum_chrome_version = excluded.minimum_chrome_version,
               permissions = excluded.permissions, host_permissions = excluded.host_permissions,
               content_script_matches = excluded.content_script_matches,
               has_web_accessible_resources = excluded.has_web_accessible_resources, icon_path = excluded.icon_path,
               added_at = excluded.added_at, updated_at = excluded.updated_at, last_checked_at = NULL, removed_at = NULL,
               managed_settings = NULL
             WHERE extensions.removed_at IS NOT NULL`,
          )
          .run({ id, source, version, now, ...factColumns(facts) }).changes === 1;
      if (added) {
        this.insertGroupRows(id, groupIds);
        if (allProfiles) this.setAllProfiles(id, true);
      }
      return added;
    });
    return write();
  }

  // A new current version: the facts follow it, and the available version clears.
  setVersion(id: string, version: string, previousVersion: string | null, facts: ExtensionFacts, now: string): void {
    this.db
      .prepare(
        `UPDATE extensions SET version = @version, previous_version = @previous_version, available_version = NULL,
           review_permissions = NULL, name = @name, manifest_version = @manifest_version,
           minimum_chrome_version = @minimum_chrome_version, permissions = @permissions,
           host_permissions = @host_permissions, content_script_matches = @content_script_matches,
           has_web_accessible_resources = @has_web_accessible_resources, icon_path = @icon_path, updated_at = @now
         WHERE id = @id`,
      )
      .run({ id, version, previous_version: previousVersion, now, ...factColumns(facts) });
  }

  setAvailable(id: string, availableVersion: string | null, reviewPermissions: string[] | null): void {
    this.db
      .prepare("UPDATE extensions SET available_version = ?, review_permissions = ? WHERE id = ?")
      .run(availableVersion, reviewPermissions === null ? null : JSON.stringify(reviewPermissions), id);
  }

  // The update claim of spec 2.9. One entry per transaction, so a second core
  // process skips an entry that this one claimed.
  claimCheck(id: string, now: string, staleBefore: string): boolean {
    const claim = this.db.transaction(
      () =>
        this.db
          .prepare(
            "UPDATE extensions SET last_checked_at = ? WHERE id = ? AND (last_checked_at IS NULL OR last_checked_at < ?)",
          )
          .run(now, id, staleBefore).changes === 1,
    );
    return claim();
  }

  // The user's managed settings of a live entry (extension-settings spec 2.5), or
  // null for none.
  managedSettings(id: string): Record<string, unknown> | null {
    const row = this.db.prepare(`SELECT managed_settings FROM extensions WHERE id = ? AND ${LIVE}`).get(id) as
      | { managed_settings: string | null }
      | undefined;
    if (!row || row.managed_settings === null) return null;
    const parsed: unknown = JSON.parse(row.managed_settings);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(`extensions.managed_settings of ${id} holds ${row.managed_settings}, which is not a JSON object`);
    }
    return parsed as Record<string, unknown>;
  }

  // null clears the column: the entry then takes the shipped defaults only.
  setManagedSettings(id: string, settings: Record<string, unknown> | null): void {
    this.db
      .prepare(`UPDATE extensions SET managed_settings = ? WHERE id = ? AND ${LIVE}`)
      .run(settings === null ? null : JSON.stringify(settings), id);
  }

  groupIdsOf(extensionId: string): string[] {
    const rows = this.db
      .prepare("SELECT group_id FROM group_extensions WHERE extension_id = ? ORDER BY group_id")
      .all(extensionId) as { group_id: string }[];
    return rows.map((row) => row.group_id);
  }

  // An absent allProfiles keeps the stored value.
  setGroups(extensionId: string, groupIds: string[], allProfiles?: boolean): void {
    const write = this.db.transaction(() => {
      this.db.prepare("DELETE FROM group_extensions WHERE extension_id = ?").run(extensionId);
      this.insertGroupRows(extensionId, groupIds);
      if (allProfiles !== undefined) this.setAllProfiles(extensionId, allProfiles);
    });
    write();
  }

  // The live extension ids of one group.
  groupExtensionIds(groupId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT g.extension_id FROM group_extensions g JOIN extensions e ON e.id = g.extension_id
         WHERE g.group_id = ? AND e.${LIVE} ORDER BY g.extension_id`,
      )
      .all(groupId) as { extension_id: string }[];
    return rows.map((row) => row.extension_id);
  }

  allProfiles(extensionId: string): boolean {
    return this.db.prepare("SELECT 1 FROM all_profile_extensions WHERE extension_id = ?").get(extensionId) !== undefined;
  }

  setAllProfiles(extensionId: string, on: boolean): void {
    const statement = on
      ? "INSERT OR IGNORE INTO all_profile_extensions (extension_id) VALUES (?)"
      : "DELETE FROM all_profile_extensions WHERE extension_id = ?";
    this.db.prepare(statement).run(extensionId);
  }

  // The live extension ids that every profile inherits.
  allProfileExtensionIds(): string[] {
    const rows = this.db
      .prepare(
        `SELECT a.extension_id FROM all_profile_extensions a JOIN extensions e ON e.id = a.extension_id
         WHERE e.${LIVE} ORDER BY a.extension_id`,
      )
      .all() as { extension_id: string }[];
    return rows.map((row) => row.extension_id);
  }

  // The live ids a profile of this group inherits: All profiles and the group.
  inheritedIds(groupId: string | null | undefined): string[] {
    const ids = new Set(this.allProfileExtensionIds());
    if (groupId) for (const id of this.groupExtensionIds(groupId)) ids.add(id);
    return [...ids].sort();
  }

  // Every live group row, for the shared-set check over all profiles.
  allGroupRows(): GroupExtensionRow[] {
    const rows = this.db
      .prepare(
        `SELECT g.group_id, g.extension_id FROM group_extensions g JOIN extensions e ON e.id = g.extension_id
         WHERE e.${LIVE}`,
      )
      .all() as { group_id: string; extension_id: string }[];
    return rows.map((row) => ({ groupId: row.group_id, extensionId: row.extension_id }));
  }

  // The rows of live entries for one profile.
  profileRows(profileId: string): ProfileExtensionRow[] {
    const rows = this.db
      .prepare(
        `SELECT p.* FROM profile_extensions p JOIN extensions e ON e.id = p.extension_id
         WHERE p.profile_id = ? AND e.${LIVE} ORDER BY p.extension_id`,
      )
      .all(profileId) as ProfileExtensionDbRow[];
    return rows.map(toProfileRow);
  }

  allProfileRows(): ProfileExtensionRow[] {
    const rows = this.db
      .prepare(`SELECT p.* FROM profile_extensions p JOIN extensions e ON e.id = p.extension_id WHERE e.${LIVE}`)
      .all() as ProfileExtensionDbRow[];
    return rows.map(toProfileRow);
  }

  profileRowsOf(extensionId: string): ProfileExtensionRow[] {
    const rows = this.db
      .prepare("SELECT * FROM profile_extensions WHERE extension_id = ? ORDER BY profile_id")
      .all(extensionId) as ProfileExtensionDbRow[];
    return rows.map(toProfileRow);
  }

  // "inherit" (null) drops the row, unless it still carries a purge.
  setProfileState(profileId: string, extensionId: string, state: ProfileExtensionState | null): void {
    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO profile_extensions (profile_id, extension_id, state) VALUES (?, ?, ?)
           ON CONFLICT(profile_id, extension_id) DO UPDATE SET state = excluded.state`,
        )
        .run(profileId, extensionId, state);
      this.dropEmptyRows();
    });
    write();
  }

  markPurge(profileId: string, extensionId: string): void {
    this.db
      .prepare(
        `INSERT INTO profile_extensions (profile_id, extension_id, state, purge_pending) VALUES (?, ?, NULL, 1)
         ON CONFLICT(profile_id, extension_id) DO UPDATE SET purge_pending = 1`,
      )
      .run(profileId, extensionId);
  }

  // Every id the next launch of the profile clears, removed entries included.
  pendingPurges(profileId: string): string[] {
    const rows = this.db
      .prepare("SELECT extension_id FROM profile_extensions WHERE profile_id = ? AND purge_pending = 1 ORDER BY extension_id")
      .all(profileId) as { extension_id: string }[];
    return rows.map((row) => row.extension_id);
  }

  // The engine cleared the data of these ids. A removed entry with no purge
  // left goes with its rows.
  clearPurges(profileId: string, extensionIds: readonly string[], now: string): void {
    const write = this.db.transaction(() => {
      const clear = this.db.prepare(
        "UPDATE profile_extensions SET purge_pending = 0, data_removed_at = ? WHERE profile_id = ? AND extension_id = ?",
      );
      for (const id of extensionIds) clear.run(now, profileId, id);
      this.dropEmptyRows();
      this.db
        .prepare(
          `DELETE FROM extensions WHERE removed_at IS NOT NULL AND NOT EXISTS
             (SELECT 1 FROM profile_extensions p WHERE p.extension_id = extensions.id AND p.purge_pending = 1)`,
        )
        .run();
    });
    write();
  }

  // Remove from library (spec 2.10). purgeProfileIds get a purge row; the entry
  // row stays hidden until the last purge clears, else it goes at once.
  remove(extensionId: string, purgeProfileIds: readonly string[], now: string): void {
    const write = this.db.transaction(() => {
      this.db.prepare("DELETE FROM group_extensions WHERE extension_id = ?").run(extensionId);
      this.setAllProfiles(extensionId, false);
      for (const profileId of purgeProfileIds) this.markPurge(profileId, extensionId);
      this.db.prepare("UPDATE profile_extensions SET state = NULL WHERE extension_id = ?").run(extensionId);
      this.dropEmptyRows();
      const pending = this.db
        .prepare("SELECT COUNT(*) AS n FROM profile_extensions WHERE extension_id = ? AND purge_pending = 1")
        .get(extensionId) as { n: number };
      if (pending.n === 0) this.db.prepare("DELETE FROM extensions WHERE id = ?").run(extensionId);
      else this.db.prepare("UPDATE extensions SET removed_at = ? WHERE id = ?").run(now, extensionId);
    });
    write();
  }

  private insertGroupRows(extensionId: string, groupIds: readonly string[]): void {
    const insert = this.db.prepare("INSERT INTO group_extensions (group_id, extension_id) VALUES (?, ?)");
    for (const groupId of new Set(groupIds)) insert.run(groupId, extensionId);
  }

  private dropEmptyRows(): void {
    this.db.prepare("DELETE FROM profile_extensions WHERE state IS NULL AND purge_pending = 0").run();
  }
}
