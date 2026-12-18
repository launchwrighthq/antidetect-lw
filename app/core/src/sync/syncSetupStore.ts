// The last sync setup, kept as the settings row syncSetup (window-synchronizer spec 2.12, D17),
// so the Sync screen opens with it after a core restart. The row holds profile ids and numbers
// only. A row this code cannot read gives the defaults, and the next start writes a fresh row.

import { isLaunchDisplay, type LaunchDisplay } from "@antidetect/contracts";
import type { SettingsStore } from "../settingsStore.ts";
import { DEFAULT_JITTER, JITTER_LIMITS, type SyncJitter } from "./syncTypes.ts";
import { invalidSyncArgument } from "./syncRefusals.ts";

export interface SyncSetup {
  leaderId: string | null;
  followerIds: string[];
  jitter: SyncJitter;
  launchDisplay: LaunchDisplay;
}

export const DEFAULT_SETUP: SyncSetup = { leaderId: null, followerIds: [], jitter: DEFAULT_JITTER, launchDisplay: "hidden" };

export function assertValidJitter(jitter: SyncJitter): void {
  const { minMs, maxMs } = jitter;
  const minOk = Number.isFinite(minMs) && minMs >= JITTER_LIMITS.minMs.min && minMs <= JITTER_LIMITS.minMs.max;
  const maxOk = Number.isFinite(maxMs) && maxMs >= minMs && maxMs <= JITTER_LIMITS.maxMs.limit;
  if (!minOk || !maxOk) {
    throw invalidSyncArgument(
      `jitter ${minMs} to ${maxMs} ms is outside the range: minMs ${JITTER_LIMITS.minMs.min} to ${JITTER_LIMITS.minMs.max}, maxMs minMs to ${JITTER_LIMITS.maxMs.limit}`,
    );
  }
}

function parseSetup(json: string): SyncSetup | null {
  const value: unknown = JSON.parse(json);
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const jitter = row.jitter as Record<string, unknown> | null | undefined;
  const valid =
    (row.leaderId === null || typeof row.leaderId === "string") &&
    Array.isArray(row.followerIds) &&
    row.followerIds.every((id) => typeof id === "string") &&
    typeof jitter?.minMs === "number" &&
    typeof jitter.maxMs === "number" &&
    isLaunchDisplay(row.launchDisplay);
  if (!valid) return null;
  return {
    leaderId: row.leaderId as string | null,
    followerIds: row.followerIds as string[],
    jitter: { minMs: jitter.minMs as number, maxMs: jitter.maxMs as number },
    launchDisplay: row.launchDisplay as LaunchDisplay,
  };
}

export class SyncSetupStore {
  constructor(private readonly settings: SettingsStore) {}

  read(): SyncSetup {
    const json = this.settings.syncSetupJson();
    if (json === null) return DEFAULT_SETUP;
    try {
      return parseSetup(json) ?? DEFAULT_SETUP;
    } catch (error) {
      process.stderr.write(`sync setup row is not JSON, using the defaults: ${error instanceof Error ? error.message : String(error)}\n`);
      return DEFAULT_SETUP;
    }
  }

  save(setup: SyncSetup): void {
    const row: SyncSetup = {
      leaderId: setup.leaderId,
      followerIds: [...setup.followerIds],
      jitter: { minMs: setup.jitter.minMs, maxMs: setup.jitter.maxMs },
      launchDisplay: setup.launchDisplay,
    };
    this.settings.saveSyncSetupJson(JSON.stringify(row));
  }
}
