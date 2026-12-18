// The planner of the restore batch (stop-all-restore spec 2.4, D6). params.profiles
// holds one display per profile in launch order; a retry sends the same params
// with the failed ids. Each item launches with its display and no start page.

import { isLaunchDisplay, type LaunchDisplay, type LaunchOrigin } from "@antidetect/contracts";
import { invalidParams } from "./batchActions.ts";
import type { BatchDeps, BatchPlan, PlannedItem } from "./batchPlan.ts";
import type { RestoreSetRow } from "./runningRecordStore.ts";

function displays(params: Record<string, unknown>): Map<string, LaunchDisplay> {
  const list = params.profiles;
  const valid =
    Array.isArray(list) &&
    list.every((entry: unknown) => {
      const row = entry as { id?: unknown; display?: unknown } | null;
      return typeof row === "object" && row !== null && typeof row.id === "string" && isLaunchDisplay(row.display);
    });
  if (!valid) throw invalidParams('restore needs params.profiles, a list of {id, display: "visible" or "hidden"}');
  return new Map((list as Array<{ id: string; display: LaunchDisplay }>).map((row) => [row.id, row.display]));
}

export function restoreParams(rows: RestoreSetRow[]): Record<string, unknown> {
  return { profiles: rows.map((row) => ({ id: row.profileId, display: row.display })) };
}

export async function planRestore(
  deps: BatchDeps,
  profileIds: string[],
  params: Record<string, unknown>,
  origin?: LaunchOrigin,
): Promise<BatchPlan> {
  const byId = displays(params);
  const ids = [...new Set(profileIds)];
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) throw invalidParams(`params.profiles has no display for ${missing.join(", ")}`);
  const names = new Map((await deps.ctx.profiles.list()).map((profile) => [profile.id, profile.name]));
  const { sessions } = deps.ctx;
  const items = ids.map((profileId): PlannedItem => {
    const display = byId.get(profileId) as LaunchDisplay;
    const name = names.get(profileId);
    const label = name ?? profileId;
    const running = sessions.get(profileId) || sessions.isLaunching?.(profileId);
    const skip = !name
      ? { code: "not_found", message: `profile ${profileId} was deleted or moved to the trash` }
      : running
        ? { code: "already_running", message: `profile ${label} is already running` }
        : undefined;
    return {
      profileId,
      row: null,
      label,
      proxyLabel: null,
      ...(skip ? { skip } : {}),
      run: async () => (await deps.api.launchProfile(profileId, display, false, false, origin), {}),
    };
  });
  const stored = ids.map((id) => ({ id, display: byId.get(id) }));
  return { items, storedParams: { profiles: stored, ...(origin ? { origin } : {}) } };
}
