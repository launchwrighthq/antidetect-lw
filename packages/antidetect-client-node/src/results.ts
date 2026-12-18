// Value objects that Session members return: NavigationResult and Dialog (browser-client spec
// 2.6, 2.7).

import type { DialogAction, DialogOutcome, DialogRecord, DialogType } from "./types/results.ts";

/** The committed URL and the HTTP status of the main document. String(result) is the URL. */
export class NavigationResult {
  constructor(
    readonly url: string,
    readonly status: number | null = null,
  ) {}

  static fromJson(result: { url: string; status?: number }): NavigationResult {
    return new NavigationResult(result.url, result.status ?? null);
  }

  toString(): string {
    return this.url;
  }
}

export class Dialog {
  readonly seq: number;
  readonly type: DialogType;
  readonly message: string;
  readonly url: string;
  readonly action: DialogAction;
  readonly outcome: DialogOutcome;
  readonly openedAt: number;
  readonly defaultPrompt: string | null;
  readonly frameId: string | null;
  readonly promptText: string | null;
  readonly closedAt: number | null;

  constructor(record: DialogRecord) {
    this.seq = record.seq;
    this.type = record.type;
    this.message = record.message;
    this.url = record.url;
    this.action = record.action;
    this.outcome = record.outcome;
    this.openedAt = record.openedAt;
    this.defaultPrompt = record.defaultPrompt ?? null;
    this.frameId = record.frameId ?? null;
    this.promptText = record.promptText ?? null;
    this.closedAt = record.closedAt ?? null;
  }

  static fromJson(record: DialogRecord): Dialog {
    return new Dialog(record);
  }
}
