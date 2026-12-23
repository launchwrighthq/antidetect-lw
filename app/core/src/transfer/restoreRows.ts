// The database writes of a restore (profile-backup-transfer spec 2.12 step 7, D8).
// One transaction writes the profile row, the options, the group, the tags, the
// status, the proxy, the transferred devices and the extension rows. The later steps are async, so the
// transaction commits first and undo() is the compensation that removes every row
// it wrote and, for a Replace, puts back the old profile and every row of a table
// that the foreign key cascade emptied.

import { randomUUID } from "node:crypto";
import { insertProfileRow, type BrowserProfile, type Db } from "@antidetect/profiles";
import type { ProfileOptions } from "@antidetect/contracts";
import { ProfileOptionsStore } from "../profileOptionsStore.ts";
import type { ArchivedDevice, ArchiveManifest, ArchiveSecrets } from "./archiveManifest.ts";
import { writeExtensionRows, type AddedExtension } from "./extensionRestore.ts";
import { removeCreatedLabels, restoreStatus, restoreTags } from "./labelArchive.ts";
import { leasePasswordKey } from "../leaseStore.ts";
import { deleteRestoredAccount, insertRestoredHolds, insertRestoredProxy } from "./proxyRestore.ts";
import { insertRestoredRules, type RestoredRules } from "./ruleArchive.ts";
import type { TransferredDeviceStore } from "./transferredDeviceStore.ts";

export interface RowPlan {
  manifest: ArchiveManifest;
  secrets: ArchiveSecrets | null;
  restoredId: string;
  restoredName: string;
  userDataDir: string;
  otherInstall: boolean;
  replace: boolean;
  // The archived devices this machine lacks.
  carried: ArchivedDevice[];
  // The archived devices whose storage or bluetooth block this machine lacks.
  hostSignalFills: ArchivedDevice[];
  // The archived extensions this library lacks.
  addedExtensions: AddedExtension[];
}

export interface RowsWritten {
  proxyId: string | null;
  // The proxies rows of the restored proxy rules, whose passwords go in after the commit.
  ruleProxies: RestoredRules["proxies"];
  // The keychain entries of the replaced profile's proxies and rule leases, which go at commit.
  replacedSecrets: string[];
  undo(): void;
}

type Row = Record<string, unknown>;

interface ChildTable {
  table: string;
  column: string;
}

interface Snapshot {
  proxies: Row[];
  profiles: Row[];
  children: Array<ChildTable & { rows: Row[] }>;
}

// cookie_imports names its profile with no foreign key, so no cascade reaches it.
const UNLINKED_CHILDREN: ChildTable[] = [{ table: "cookie_imports", column: "profile_id" }];

function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

// Every table with a foreign key to profiles, read from the live schema, so a
// table that a later migration adds is covered. A table that references another
// child table comes after it, so putBack inserts parents first.
function childTables(db: Db): ChildTable[] {
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map(
    (row) => row.name,
  );
  const keys = new Map(
    names.map((name) => [name, db.prepare(`PRAGMA foreign_key_list(${quoted(name)})`).all() as Array<{ table: string; from: string }>]),
  );
  const pending = names.flatMap((table) => {
    const key = keys.get(table)!.find((fk) => fk.table === "profiles");
    return key ? [{ table, column: key.from }] : [];
  });
  const ordered: ChildTable[] = [];
  while (pending.length > 0) {
    const next = pending.findIndex((child) =>
      keys.get(child.table)!.every((fk) => fk.table === child.table || !pending.some((other) => other.table === fk.table)),
    );
    if (next === -1) throw new Error(`the tables ${pending.map((child) => child.table).join(", ")} reference each other in a cycle`);
    ordered.push(...pending.splice(next, 1));
  }
  return [...ordered, ...UNLINKED_CHILDREN];
}

function insertRows(db: Db, table: string, rows: Row[]): void {
  for (const row of rows) {
    const columns = Object.keys(row);
    db.prepare(`INSERT OR REPLACE INTO ${quoted(table)} (${columns.map(quoted).join(", ")}) VALUES (${columns.map((c) => `@${c}`).join(", ")})`).run(row);
  }
}

function snapshotProfile(db: Db, profileId: string): Snapshot {
  const profiles = db.prepare("SELECT * FROM profiles WHERE id = ?").all(profileId) as Row[];
  const proxyId = (profiles[0]?.proxy_id as string | null | undefined) ?? null;
  return {
    proxies: db
      .prepare("SELECT * FROM proxies WHERE id = ? OR id IN (SELECT proxy_id FROM proxy_rules WHERE profile_id = ?) ORDER BY rowid")
      .all(proxyId, profileId) as Row[],
    profiles,
    children: childTables(db).map((child) => ({
      ...child,
      rows: db.prepare(`SELECT * FROM ${quoted(child.table)} WHERE ${quoted(child.column)} = ? ORDER BY rowid`).all(profileId) as Row[],
    })),
  };
}

function putBack(db: Db, snapshot: Snapshot): void {
  insertRows(db, "proxies", snapshot.proxies);
  insertRows(db, "profiles", snapshot.profiles);
  for (const { table, rows } of snapshot.children) insertRows(db, table, rows);
}

// The old profile goes with its rows and its proxy rules. A proxies row goes when no other
// profile or rule uses it. Returns the keychain entries that go with them.
function removeReplaced(db: Db, profileId: string, snapshot: Snapshot): string[] {
  const leases = snapshot.children.find((child) => child.table === "proxy_leases")?.rows ?? [];
  const secrets = leases.filter((row) => row.rule_id !== "").map((row) => leasePasswordKey(profileId, row.rule_id as string));
  db.prepare("DELETE FROM profiles WHERE id = ?").run(profileId);
  db.prepare("DELETE FROM cookie_imports WHERE profile_id = ?").run(profileId);
  const shared = db.prepare("SELECT 1 FROM profiles WHERE proxy_id = @id UNION SELECT 1 FROM proxy_rules WHERE proxy_id = @id");
  for (const proxy of snapshot.proxies) {
    if (shared.get({ id: proxy.id })) continue;
    db.prepare("DELETE FROM proxies WHERE id = ?").run(proxy.id);
    if (typeof proxy.credential_ref === "string") secrets.push(proxy.credential_ref);
  }
  return secrets;
}

function groupFor(db: Db, group: ArchiveManifest["group"]): { id: string | null; created: boolean } {
  if (!group) return { id: null, created: false };
  const existing = db.prepare("SELECT id FROM groups WHERE name = ? ORDER BY created_at LIMIT 1").get(group.name) as
    | { id: string }
    | undefined;
  if (existing) return { id: existing.id, created: false };
  const id = randomUUID();
  db.prepare("INSERT INTO groups (id, name, color, created_at) VALUES (?, ?, ?, ?)").run(
    id,
    group.name,
    group.color,
    new Date().toISOString(),
  );
  return { id, created: true };
}

// Seeds, options and times come from the archive. On another install the
// self-test score goes, because it depends on the host (spec 2.9).
function restoredProfile(plan: RowPlan, groupId: string | null, proxyId: string | null, status: string): BrowserProfile {
  const { groupId: _group, proxyId: _proxy, lastSelfTestScore, ephemeral: _ephemeral, ...archived } = plan.manifest.profile;
  const profile: BrowserProfile = { ...archived, id: plan.restoredId, name: plan.restoredName, status, userDataDir: plan.userDataDir };
  if (groupId !== null) profile.groupId = groupId;
  if (proxyId !== null) profile.proxyId = proxyId;
  if (!plan.otherInstall && lastSelfTestScore !== undefined) profile.lastSelfTestScore = lastSelfTestScore;
  return profile;
}

// A restore and an import start with extension automation off, whatever the
// archive holds (extension-automation D18).
function restoredOptions(options: ProfileOptions): ProfileOptions {
  return { ...options, automation: { ...options.automation, extensions: false } };
}

function insertSelfTests(db: Db, plan: RowPlan): void {
  if (plan.otherInstall) return;
  const insert = db.prepare(
    "INSERT INTO self_test_results (id, profile_id, run_at, site, verdict, trust_score, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  for (const run of plan.manifest.selfTestResults) {
    insert.run(randomUUID(), plan.restoredId, run.runAt, run.site, run.verdict, run.trustScore, run.detailJson);
  }
}

export function writeRestoreRows(db: Db, devices: TransferredDeviceStore, plan: RowPlan): RowsWritten {
  const write = db.transaction((): RowsWritten => {
    const snapshot = plan.replace ? snapshotProfile(db, plan.restoredId) : null;
    const replacedSecrets = snapshot ? removeReplaced(db, plan.restoredId, snapshot) : [];
    const group = groupFor(db, plan.manifest.group);
    const restoredScripts = new Map<string, string>();
    const proxy = plan.manifest.proxy ? insertRestoredProxy(db, plan.manifest.proxy, plan.secrets, restoredScripts) : null;
    const status = restoreStatus(db, plan.manifest);
    insertProfileRow(db, restoredProfile(plan, group.id, proxy?.proxyId ?? null, status.id));
    const createdTags = restoreTags(db, plan.manifest, plan.restoredId);
    const rules = insertRestoredRules(db, plan.restoredId, plan.manifest.proxyRules ?? [], plan.secrets, restoredScripts);
    insertRestoredHolds(db, plan.restoredId, plan.manifest);
    new ProfileOptionsStore(db).set(plan.restoredId, restoredOptions(plan.manifest.options));
    insertSelfTests(db, plan);
    writeExtensionRows(db, { extensions: plan.manifest.extensions, added: plan.addedExtensions, profileId: plan.restoredId, groupId: group.id });
    const insertedDevices = plan.carried.filter((device) => devices.get(device.id) === null);
    const createdAt = new Date().toISOString();
    for (const device of insertedDevices) devices.insert({ ...device, createdAt });
    const undoFills = plan.hostSignalFills.map((device) => devices.fillHostSignals({ ...device, createdAt }));

    const undo = db.transaction(() => {
      db.prepare("DELETE FROM profiles WHERE id = ?").run(plan.restoredId);
      const proxies = [...(proxy ? [proxy.proxyId] : []), ...rules.proxies.map((row) => row.proxyId)];
      const scripts = [...(proxy?.createdScriptId ? [proxy.createdScriptId] : []), ...rules.createdScriptIds];
      const accounts = [...(proxy?.createdAccountId ? [proxy.createdAccountId] : []), ...rules.createdAccountIds];
      for (const id of proxies) db.prepare("DELETE FROM proxies WHERE id = ?").run(id);
      for (const id of scripts) db.prepare("DELETE FROM proxy_scripts WHERE id = ?").run(id);
      for (const id of accounts) deleteRestoredAccount(db, id);
      for (const device of insertedDevices) db.prepare("DELETE FROM transferred_devices WHERE id = ?").run(device.id);
      for (const undoFill of undoFills) undoFill();
      for (const { entry } of plan.addedExtensions) db.prepare("DELETE FROM extensions WHERE id = ?").run(entry.id);
      if (snapshot) putBack(db, snapshot);
      if (group.created && !db.prepare("SELECT 1 FROM profiles WHERE group_id = ?").get(group.id)) {
        db.prepare("DELETE FROM groups WHERE id = ?").run(group.id);
      }
      removeCreatedLabels(db, createdTags, status.created);
    });
    return { proxyId: proxy?.proxyId ?? null, ruleProxies: rules.proxies, replacedSecrets, undo: () => undo() };
  });
  return write();
}
