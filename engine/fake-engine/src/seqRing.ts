// The ring behind the cursor reads of the engine IPC: readCapturedRequests,
// readFrameEvents and readDialogs. Each entry carries the seq of its last
// change, and a read returns the entries above since, in seq order.

import { CAPTURE_LIMITS, type CursorParams } from "@antidetect/contracts";

const READ_LIMIT_MAX = 2000;

export interface CursorPage<T> {
  entries: T[];
  cursor: number;
  truncated: boolean;
}

export class SeqRing<T extends { seq: number }> {
  private entries: T[] = [];
  private droppedThrough = 0;

  constructor(
    private readonly capacity: number,
    private readonly onDrop: (entry: T) => void = () => undefined,
  ) {}

  push(entry: T): void {
    this.entries.push(entry);
    while (this.entries.length > this.capacity) {
      const dropped = this.entries.shift();
      if (dropped === undefined) break;
      this.droppedThrough = Math.max(this.droppedThrough, dropped.seq);
      this.onDrop(dropped);
    }
  }

  // The entry changed and next carries its new seq, so it moves to the end.
  replace(previous: T, next: T): void {
    const index = this.entries.indexOf(previous);
    if (index >= 0) this.entries.splice(index, 1);
    this.push(next);
  }

  find(match: (entry: T) => boolean): T | undefined {
    return this.entries.find(match);
  }

  read(params: CursorParams, keep: (entry: T) => boolean = () => true): CursorPage<T> {
    const since = params.since ?? 0;
    const limit = Math.min(Math.max(params.limit ?? CAPTURE_LIMITS.readLimitDefault, 1), READ_LIMIT_MAX);
    const page = this.entries.filter((entry) => entry.seq > since && keep(entry)).slice(0, limit);
    return { entries: page, cursor: page.at(-1)?.seq ?? since, truncated: this.droppedThrough > since };
  }

  clear(): void {
    for (const entry of this.entries) this.onDrop(entry);
    this.entries = [];
    this.droppedThrough = 0;
  }
}
