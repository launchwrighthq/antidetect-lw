// The warmup_plans table (spec 2.3, 3.1). profileIds keeps the order of the
// dialog, so the progress panel lists profiles as the user picked them.

import { randomUUID } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import type { WarmupPlanSettings, WarmupPlanState } from "@antidetect/contracts";
import { FINAL_STATES_SQL } from "./sessionStore.ts";

export interface WarmupPlanRow {
  id: string;
  createdAt: string;
  state: WarmupPlanState;
  settings: WarmupPlanSettings;
  siteListIds: string[];
  profileIds: string[];
}

interface PlanRow {
  id: string;
  created_at: string;
  state: WarmupPlanState;
  settings_json: string;
  site_list_ids_json: string;
  profile_ids_json: string;
}

export function newWarmupPlanId(): string {
  return `warmup-plan-${randomUUID()}`;
}

function toPlan(row: PlanRow): WarmupPlanRow {
  return {
    id: row.id,
    createdAt: row.created_at,
    state: row.state,
    settings: JSON.parse(row.settings_json) as WarmupPlanSettings,
    siteListIds: JSON.parse(row.site_list_ids_json) as string[],
    profileIds: JSON.parse(row.profile_ids_json) as string[],
  };
}

export class WarmupPlanStore {
  constructor(private readonly db: Db) {}

  insert(plan: WarmupPlanRow): void {
    this.db
      .prepare(
        `INSERT INTO warmup_plans (id, created_at, state, settings_json, site_list_ids_json, profile_ids_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(plan.id, plan.createdAt, plan.state, JSON.stringify(plan.settings), JSON.stringify(plan.siteListIds), JSON.stringify(plan.profileIds));
  }

  get(id: string): WarmupPlanRow | null {
    const row = this.db.prepare("SELECT * FROM warmup_plans WHERE id = ?").get(id) as PlanRow | undefined;
    return row ? toPlan(row) : null;
  }

  // Newest first.
  list(): WarmupPlanRow[] {
    const rows = this.db.prepare("SELECT * FROM warmup_plans ORDER BY created_at DESC, id").all() as PlanRow[];
    return rows.map(toPlan);
  }

  setState(id: string, state: WarmupPlanState): void {
    const result = this.db.prepare("UPDATE warmup_plans SET state = ? WHERE id = ?").run(state, id);
    if (result.changes !== 1) throw new Error(`warm-up plan ${id} does not exist; its state cannot become ${state}`);
  }

  // The tick calls this after it marks sessions missed. One statement, so two
  // cores settle a plan once, and a claimed or running session keeps it active.
  settleFinished(): number {
    return this.db
      .prepare(
        `UPDATE warmup_plans SET state = 'done' WHERE state = 'active' AND NOT EXISTS (
           SELECT 1 FROM warmup_sessions s WHERE s.plan_id = warmup_plans.id AND s.state NOT IN ${FINAL_STATES_SQL})`,
      )
      .run().changes;
  }

  // The active plan that still has a session to run for this profile (gate already_warming).
  activePlanIdForProfile(profileId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT p.id FROM warmup_plans p WHERE p.state = 'active' AND EXISTS (
           SELECT 1 FROM warmup_sessions s WHERE s.plan_id = p.id AND s.profile_id = ?
             AND s.state NOT IN ${FINAL_STATES_SQL})
         ORDER BY p.created_at DESC LIMIT 1`,
      )
      .get(profileId) as { id: string } | undefined;
    return row?.id ?? null;
  }

  // The site lists that an active plan uses: a delete of one answers 409 in_use.
  activeSiteListIds(): Set<string> {
    const rows = this.db.prepare("SELECT site_list_ids_json FROM warmup_plans WHERE state = 'active'").all() as Array<{ site_list_ids_json: string }>;
    return new Set(rows.flatMap((row) => JSON.parse(row.site_list_ids_json) as string[]));
  }
}
