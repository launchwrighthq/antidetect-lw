// The poll of the team profile list (team-sharing spec 2.3, 2.6). refresh reads
// GET /v1/profiles?since=<cursor>, caches each answer in team_cache for offline
// display and materializes new profiles on this machine. A head revision or a
// record version below the highest this core saw is refused and logged, and
// the cached state stays, so a server cannot roll a profile back unseen (R216).

import type { TeamProfileState } from "@antidetect/contracts";
import type { TeamProfileClient } from "./teamProfileClient.ts";
import type { TeamProfileStore } from "./teamProfileStore.ts";
import type { TeamIdentity, TeamSync } from "./teamSync.ts";

export interface TeamProfileListDeps {
  store: TeamProfileStore;
  client: Pick<TeamProfileClient, "list">;
  identity: TeamIdentity;
  sync: Pick<TeamSync, "applyServerState">;
  // Deletes the local copy of a profile the server deleted, unless it runs.
  removeLocal(profileId: string): Promise<void>;
  log?: (line: string) => void;
}

export interface RefreshResult {
  applied: string[];
  refused: string[];
}

export function createTeamProfileList(deps: TeamProfileListDeps) {
  const log = deps.log ?? ((line: string) => process.stderr.write(`${line}\n`));

  function isRollback(state: TeamProfileState): boolean {
    const row = deps.store.get(state.id);
    if (!row) return false;
    return state.headRev < row.highestHeadRev || state.recordVersion < row.highestRecordVersion;
  }

  async function refresh(): Promise<RefreshResult> {
    const result: RefreshResult = { applied: [], refused: [] };
    if (!deps.identity.isActive()) return result;
    const cache = deps.store.cachedList();
    const answer = await deps.client.list(cache.cursor);
    for (const state of answer.profiles) {
      if (isRollback(state)) {
        const row = deps.store.get(state.id)!;
        log(
          `team profile ${state.id}: refused head ${state.headRev} and record ${state.recordVersion}; ` +
            `this core saw head ${row.highestHeadRev} and record ${row.highestRecordVersion}`,
        );
        result.refused.push(state.id);
        continue;
      }
      cache.profiles[state.id] = state;
      if (state.deletedAt !== null) {
        if (deps.store.get(state.id)) await deps.removeLocal(state.id);
        continue;
      }
      const row = deps.store.get(state.id);
      if (row && state.headRev > row.highestHeadRev) deps.store.update(state.id, { highestHeadRev: state.headRev });
      await deps.sync.applyServerState(state);
      result.applied.push(state.id);
    }
    cache.cursor = answer.cursor;
    deps.store.saveList(cache);
    return result;
  }

  return { refresh };
}

export type TeamProfileList = ReturnType<typeof createTeamProfileList>;
