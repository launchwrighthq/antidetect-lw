// The dialog policy and history of browser-client spec 2.7. The engine starts
// with "show". The fake answers at once and records closedAt as openedAt plus
// a delay drawn from the policy range, so no test sleeps for it.

import {
  DIALOG_DELAY_MS,
  DIALOG_HISTORY_ENTRIES,
  type CursorParams,
  type DialogPolicy,
  type DialogRecord,
  type DialogType,
  type ReadDialogsResult,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { SeqRing } from "./seqRing.ts";

export interface DialogOpening {
  type: DialogType;
  message: string;
  defaultPrompt?: string;
  frameId: string;
  url: string;
}

interface ResolvedPolicy {
  action: DialogPolicy["action"];
  promptText?: string;
  minDelayMs: number;
  maxDelayMs: number;
}

const SHOW: ResolvedPolicy = { action: "show", minDelayMs: DIALOG_DELAY_MS.min, maxDelayMs: DIALOG_DELAY_MS.max };

function bound(value: number | undefined, fallback: number, name: string): number {
  const ms = value ?? fallback;
  if (!Number.isFinite(ms) || ms < 0) throw new EngineRpcError("invalid_argument", `${name} must be a number of ms at 0 or above, got ${ms}`);
  return Math.min(ms, DIALOG_DELAY_MS.limit);
}

export class DialogLog {
  private policy: ResolvedPolicy = SHOW;
  private seq = 0;
  private readonly ring = new SeqRing<DialogRecord>(DIALOG_HISTORY_ENTRIES);

  constructor(
    private readonly now: () => number,
    private readonly random: () => number = Math.random,
  ) {}

  setPolicy(policy: DialogPolicy): void {
    const minDelayMs = bound(policy.minDelayMs, DIALOG_DELAY_MS.min, "minDelayMs");
    const maxDelayMs = bound(policy.maxDelayMs, Math.max(DIALOG_DELAY_MS.max, minDelayMs), "maxDelayMs");
    if (minDelayMs > maxDelayMs) throw new EngineRpcError("invalid_argument", `minDelayMs ${minDelayMs} is above maxDelayMs ${maxDelayMs}`);
    this.policy = { action: policy.action, minDelayMs, maxDelayMs };
    if (policy.promptText !== undefined) this.policy.promptText = policy.promptText;
  }

  open(opening: DialogOpening): DialogRecord {
    this.seq += 1;
    const { action, minDelayMs, maxDelayMs } = this.policy;
    const record: DialogRecord = { seq: this.seq, ...opening, action, outcome: "pending", openedAt: this.now() };
    if (action !== "show") {
      // dismiss accepts a beforeunload too, so a leave-page warning never cancels a navigation.
      record.outcome = action === "accept" || opening.type === "beforeunload" ? "accepted" : "dismissed";
      record.closedAt = record.openedAt + Math.round(minDelayMs + this.random() * (maxDelayMs - minDelayMs));
      if (action === "accept" && opening.type === "prompt") record.promptText = this.policy.promptText ?? opening.defaultPrompt ?? "";
    }
    this.ring.push(record);
    return record;
  }

  read(params: CursorParams): ReadDialogsResult {
    const page = this.ring.read(params);
    return { dialogs: page.entries.map((record) => ({ ...record })), cursor: page.cursor, truncated: page.truncated };
  }

  reset(): void {
    this.policy = SHOW;
    this.ring.clear();
  }
}
