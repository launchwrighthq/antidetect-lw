// The group keys this machine holds (team-sharing spec 2.6). The server sends
// the wraps of this machine (GET /v1/keys) and the groups (GET /v1/groups).
// The core keeps both in team_cache key "keyring": a wrap opens only with the
// machine key from the keychain, so app.db holds no plain key. Plain keys live
// in process memory only, rebuilt by load at start, so an offline start still
// reads team profiles (spec 2.12).

import type { KeyWrap, TeamGroup } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import { decryptName, TeamDecryptError, unwrapGroupKey } from "./teamCrypto.ts";
import { readCache, writeCache } from "./teamAccountStore.ts";
import type { TeamHttp } from "./teamHttp.ts";

const KEYRING_CACHE_KEY = "keyring";

export interface GroupKey {
  version: number;
  key: Buffer;
}

export interface TeamKeyring {
  load(): Promise<void>;
  refresh(): Promise<void>;
  currentKey(groupId: string): GroupKey | null;
  keyFor(groupId: string, version: number): Buffer | null;
  // Every version held of one group, oldest first.
  keysOf(groupId: string): GroupKey[];
  groupName(groupId: string): string | null;
  groups(): TeamGroup[];
  heldGroupIds(): string[];
  hasAnyKey(): boolean;
  // Adds a key this core made or unwrapped itself, before the server lists it.
  install(groupId: string, version: number, key: Buffer): void;
  clear(): void;
}

export interface TeamKeyringDeps {
  http: TeamHttp;
  db: Db;
  machineKey(): Promise<string | null>;
  machineId(): string | null;
  now?: () => Date;
}

interface KeyringCache {
  wraps: KeyWrap[];
  groups: TeamGroup[];
}

export function createTeamKeyring(deps: TeamKeyringDeps): TeamKeyring {
  const now = deps.now ?? (() => new Date());
  const keys = new Map<string, Map<number, Buffer>>();
  let groups: TeamGroup[] = [];

  function put(groupId: string, version: number, key: Buffer): void {
    let versions = keys.get(groupId);
    if (!versions) {
      versions = new Map();
      keys.set(groupId, versions);
    }
    versions.set(version, key);
  }

  async function unwrapAll(wraps: KeyWrap[]): Promise<void> {
    const privateKey = await deps.machineKey();
    const machineId = deps.machineId();
    if (!privateKey || !machineId) return;
    for (const wrap of wraps) {
      try {
        put(wrap.groupId, wrap.version, unwrapGroupKey(privateKey, wrap, machineId));
      } catch (error) {
        if (!(error instanceof TeamDecryptError)) throw error;
        process.stderr.write(`team keyring: skipped the wrap of group ${wrap.groupId} v${wrap.version}: ${error.message}\n`);
      }
    }
  }

  function keysOf(groupId: string): GroupKey[] {
    const versions = keys.get(groupId);
    if (!versions) return [];
    return [...versions.entries()].sort((a, b) => a[0] - b[0]).map(([version, key]) => ({ version, key }));
  }

  return {
    async load() {
      const cached = readCache<KeyringCache>(deps.db, KEYRING_CACHE_KEY);
      if (!cached) return;
      groups = cached.groups;
      await unwrapAll(cached.wraps);
    },
    async refresh() {
      const wraps = await deps.http.request<KeyWrap[]>("GET", "/v1/keys");
      const listed = await deps.http.request<TeamGroup[]>("GET", "/v1/groups");
      groups = listed;
      await unwrapAll(wraps);
      writeCache(deps.db, KEYRING_CACHE_KEY, { wraps, groups: listed } satisfies KeyringCache, now());
    },
    currentKey(groupId) {
      const held = keysOf(groupId);
      const group = groups.find((entry) => entry.id === groupId);
      if (group) return held.find((entry) => entry.version === group.keyVersion) ?? null;
      return held.at(-1) ?? null;
    },
    keyFor(groupId, version) {
      return keys.get(groupId)?.get(version) ?? null;
    },
    keysOf,
    groupName(groupId) {
      const group = groups.find((entry) => entry.id === groupId);
      if (!group) return null;
      // The name stays under the key version it was written with.
      for (const { key } of keysOf(groupId).reverse()) {
        try {
          return decryptName(key, groupId, group.nameCt);
        } catch (error) {
          if (!(error instanceof TeamDecryptError)) throw error;
        }
      }
      return null;
    },
    groups: () => groups,
    heldGroupIds: () => [...keys.keys()],
    hasAnyKey: () => keys.size > 0,
    install: put,
    clear() {
      keys.clear();
      groups = [];
      writeCache(deps.db, KEYRING_CACHE_KEY, { wraps: [], groups: [] } satisfies KeyringCache, now());
    },
  };
}
