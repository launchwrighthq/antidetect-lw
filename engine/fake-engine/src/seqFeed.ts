// A ring of events with seq and at behind a long poll, for readProfileBarKeys
// and readTabProxyRequests. A read answers at the first event above since, or
// after waitMs.

import type { DistributiveOmit } from "@antidetect/contracts";
import { SeqRing } from "./seqRing.ts";
import { SeqWaits, waitMsOf } from "./seqWaits.ts";

export class SeqFeed<T extends { seq: number; at: number }> {
  private seq = 0;
  // A new session ends each pending read.
  private session = 0;
  private readonly ring: SeqRing<T>;
  private readonly waits = new SeqWaits();

  constructor(
    private readonly capacity: number,
    private readonly now: () => number,
  ) {
    this.ring = new SeqRing<T>(capacity);
  }

  append(fields: DistributiveOmit<T, "seq" | "at">): void {
    this.seq += 1;
    this.ring.push({ ...fields, seq: this.seq, at: this.now() } as unknown as T);
    this.waits.wake();
  }

  async read(params: { since?: number; waitMs?: number }): Promise<{ events: T[]; cursor: number }> {
    const waitMs = waitMsOf(params.waitMs);
    const since = params.since ?? 0;
    const first = this.page(since);
    if (first.events.length > 0 || waitMs === 0) return first;
    const session = this.session;
    await this.waits.wait(() => this.session !== session || this.ring.find((event) => event.seq > since) !== undefined, waitMs);
    return this.page(since);
  }

  // A new session: an empty ring and seq from 1.
  reset(): void {
    this.seq = 0;
    this.session += 1;
    this.ring.clear();
    this.waits.wake();
  }

  private page(since: number): { events: T[]; cursor: number } {
    const page = this.ring.read({ since, limit: this.capacity });
    return { events: page.entries, cursor: page.cursor };
  }
}
