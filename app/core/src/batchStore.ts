// The batches and batch_items tables (bulk-actions spec 2.3, D2, D20). Every item
// change is written as it happens, so each reader and a restarted core see the
// same rows. No row holds CSV text, a proxy line, a username or a password (R1).

import {
  BATCH_ITEM_STATES,
  BATCH_RETENTION,
  type BatchAction,
  type BatchItemState,
  type BatchState,
} from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import type { BatchDto, BatchItemDto, BatchSummaryDto } from "./batchDto.ts";

export interface NewBatchItem {
  profileId: string | null;
  row: number | null;
  label: string;
  proxyLabel: string | null;
  state: "queued" | "skipped";
  code: string | null;
  message: string | null;
}

export interface ItemChange {
  state: BatchItemState;
  code?: string | null;
  message?: string | null;
  resultProfileId?: string | null;
  startedAt?: string;
  finishedAt?: string;
}

interface BatchRow {
  id: string;
  action: BatchAction;
  state: BatchState;
  params_json: string;
  total: number;
  created_at: string;
  finished_at: string | null;
}

interface ItemRow {
  seq: number;
  profile_id: string | null;
  row_number: number | null;
  label: string;
  state: BatchItemState;
  code: string | null;
  message: string | null;
  result_profile_id: string | null;
  proxy_label: string | null;
}

const SECRET_KEYS = new Set(["csv", "lines", "line"]);
const OPEN_BATCH = "('running', 'cancelling')";
const ENDED_BATCH = "('finished', 'cancelled', 'interrupted')";

// Drops the CSV text, proxy lines and every key that names a password or a username.
export function scrubParams(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (SECRET_KEYS.has(key) || /password|username/i.test(key)) continue;
    out[key] = isPlainObject(value) ? scrubParams(value) : value;
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emptyCounts(): Record<BatchItemState, number> {
  return Object.fromEntries(BATCH_ITEM_STATES.map((state) => [state, 0])) as Record<BatchItemState, number>;
}

function itemDto(row: ItemRow): BatchItemDto {
  return {
    seq: row.seq,
    profileId: row.profile_id,
    row: row.row_number,
    label: row.label,
    state: row.state,
    code: row.code,
    message: row.message,
    resultProfileId: row.result_profile_id,
    proxy: row.proxy_label,
  };
}

export class BatchStore {
  constructor(private readonly db: Db) {}

  create(id: string, action: BatchAction, params: Record<string, unknown>, items: NewBatchItem[], now: string): void {
    const insertBatch = this.db.prepare(
      "INSERT INTO batches (id, action, state, params_json, total, created_at) VALUES (?, ?, 'running', ?, ?, ?)",
    );
    const insertItem = this.db.prepare(
      `INSERT INTO batch_items (batch_id, seq, profile_id, row_number, label, state, code, message, proxy_label, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      insertBatch.run(id, action, JSON.stringify(scrubParams(params)), items.length, now);
      items.forEach((item, seq) => {
        const finished = item.state === "skipped" ? now : null;
        insertItem.run(id, seq, item.profileId, item.row, item.label, item.state, item.code, item.message, item.proxyLabel, finished);
      });
    })();
  }

  setItem(batchId: string, seq: number, change: ItemChange): void {
    this.db
      .prepare(
        `UPDATE batch_items SET state = ?,
           code = COALESCE(?, code), message = COALESCE(?, message), result_profile_id = COALESCE(?, result_profile_id),
           started_at = COALESCE(?, started_at), finished_at = COALESCE(?, finished_at)
         WHERE batch_id = ? AND seq = ?`,
      )
      .run(
        change.state,
        change.code ?? null,
        change.message ?? null,
        change.resultProfileId ?? null,
        change.startedAt ?? null,
        change.finishedAt ?? null,
        batchId,
        seq,
      );
  }

  // Ends every queued item of a batch in one state, such as cancelled or skipped.
  endQueued(batchId: string, state: "cancelled" | "skipped", code: string | null, message: string | null, now: string): void {
    this.db
      .prepare("UPDATE batch_items SET state = ?, code = ?, message = ?, finished_at = ? WHERE batch_id = ? AND state = 'queued'")
      .run(state, code, message, now, batchId);
  }

  setState(batchId: string, state: BatchState, finishedAt: string | null = null): void {
    this.db.prepare("UPDATE batches SET state = ?, finished_at = COALESCE(?, finished_at) WHERE id = ?").run(state, finishedAt, batchId);
  }

  state(batchId: string): BatchState | null {
    const row = this.db.prepare("SELECT state FROM batches WHERE id = ?").get(batchId) as { state: BatchState } | undefined;
    return row ? row.state : null;
  }

  // The profiles that a queued or running item of an open batch holds (D19).
  heldProfiles(profileIds: string[]): Set<string> {
    if (profileIds.length === 0) return new Set();
    const rows = this.db
      .prepare(
        `SELECT DISTINCT i.profile_id AS id FROM batch_items i JOIN batches b ON b.id = i.batch_id
         WHERE b.state IN ${OPEN_BATCH} AND i.state IN ('queued', 'running') AND i.profile_id IS NOT NULL`,
      )
      .all() as Array<{ id: string }>;
    const wanted = new Set(profileIds);
    return new Set(rows.map((row) => row.id).filter((id) => wanted.has(id)));
  }

  get(batchId: string): BatchDto | null {
    const row = this.db.prepare("SELECT * FROM batches WHERE id = ?").get(batchId) as BatchRow | undefined;
    if (!row) return null;
    const items = (this.db.prepare("SELECT * FROM batch_items WHERE batch_id = ? ORDER BY seq").all(batchId) as ItemRow[]).map(itemDto);
    const counts = emptyCounts();
    for (const item of items) counts[item.state] += 1;
    return { ...this.summaryOf(row, counts), items };
  }

  // Newest first, with no items.
  list(activeOnly: boolean): BatchSummaryDto[] {
    const where = activeOnly ? `WHERE state IN ${OPEN_BATCH}` : "";
    const rows = this.db.prepare(`SELECT * FROM batches ${where} ORDER BY created_at DESC, rowid DESC`).all() as BatchRow[];
    return rows.map((row) => this.summaryOf(row, this.countsOf(row.id)));
  }

  // A core start: open items and their batches read interrupted, nothing resumes (D2).
  interruptOpen(now: string): number {
    return this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE batch_items SET state = 'interrupted', finished_at = ?
           WHERE state IN ('queued', 'running') AND batch_id IN (SELECT id FROM batches WHERE state IN ${OPEN_BATCH})`,
        )
        .run(now);
      return this.db.prepare(`UPDATE batches SET state = 'interrupted', finished_at = ? WHERE state IN ${OPEN_BATCH}`).run(now).changes;
    })();
  }

  // Keeps the newest ended batches; the items go with their batch (D20).
  prune(keep: number = BATCH_RETENTION): number {
    return this.db
      .prepare(
        `DELETE FROM batches WHERE id IN (
           SELECT id FROM batches WHERE state IN ${ENDED_BATCH} ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?)`,
      )
      .run(keep).changes;
  }

  private countsOf(batchId: string): Record<BatchItemState, number> {
    const counts = emptyCounts();
    const rows = this.db
      .prepare("SELECT state, COUNT(*) AS n FROM batch_items WHERE batch_id = ? GROUP BY state")
      .all(batchId) as Array<{ state: BatchItemState; n: number }>;
    for (const row of rows) counts[row.state] = row.n;
    return counts;
  }

  private summaryOf(row: BatchRow, counts: Record<BatchItemState, number>): BatchSummaryDto {
    return {
      id: row.id,
      action: row.action,
      state: row.state,
      createdAt: row.created_at,
      finishedAt: row.finished_at,
      params: JSON.parse(row.params_json) as Record<string, unknown>,
      total: row.total,
      counts,
    };
  }
}
