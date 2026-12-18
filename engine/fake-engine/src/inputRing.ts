// The leader input capture of the fake engine (window-synchronizer spec 2.3).
// The ring holds the person's input events; the fake gets them from the
// test-only fakePersonInput request. readInputEvents waits up to waitMs for an
// event above since, and a wait blocks no other request.

import {
  INPUT_EVENT_RING_ENTRIES,
  type FakePersonInputParams,
  type InputEvent,
  type ReadInputEventsParams,
  type ReadInputEventsResult,
  type StartInputCaptureResult,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { SeqRing } from "./seqRing.ts";
import { SeqWaits, waitMsOf } from "./seqWaits.ts";

export type PersonInput = FakePersonInputParams["events"][number];

type CaptureState = "never" | "running" | "stopped";

export class InputCapture {
  private ring = new SeqRing<InputEvent>(INPUT_EVENT_RING_ENTRIES);
  private state: CaptureState = "never";
  private seq = 0;
  // Each pending read checks again when an event lands or the capture stops.
  private readonly waits = new SeqWaits();

  // Starts or restarts the capture, and clears the ring. seq keeps growing.
  start(now: number): StartInputCaptureResult {
    this.ring.clear();
    this.state = "running";
    return { startedAt: now };
  }

  stop(): void {
    if (this.state === "never") throw new EngineRpcError("capture_not_started", "call startInputCapture first");
    this.state = "stopped";
    this.waits.wake();
  }

  get capturing(): boolean {
    return this.state === "running";
  }

  get cursor(): number {
    return this.seq;
  }

  // A new session: no capture, an empty ring and seq from 1.
  reset(): void {
    this.ring.clear();
    this.state = "never";
    this.seq = 0;
    this.waits.wake();
  }

  // A stock profile reports nothing, so person input needs a running capture.
  append(events: PersonInput[]): { cursor: number } {
    if (!this.capturing) throw new EngineRpcError("capture_not_started", "fakePersonInput needs a running input capture");
    if (!Array.isArray(events)) throw new EngineRpcError("invalid_argument", "events must be a list of input events");
    for (const event of events) {
      this.seq += 1;
      this.ring.push({ ...event, seq: this.seq } as InputEvent);
    }
    this.waits.wake();
    return { cursor: this.seq };
  }

  async read(params: ReadInputEventsParams): Promise<ReadInputEventsResult> {
    const waitMs = waitMsOf(params.waitMs);
    if (this.state === "never") throw new EngineRpcError("capture_not_started", "call startInputCapture first");
    const first = this.page(params);
    if (first.events.length > 0 || waitMs === 0 || !this.capturing) return first;
    const since = params.since ?? 0;
    await this.waits.wait(() => !this.capturing || this.ring.find((event) => event.seq > since) !== undefined, waitMs);
    return this.page(params);
  }

  private page(params: ReadInputEventsParams): ReadInputEventsResult {
    const page = this.ring.read(params);
    return { events: page.entries, cursor: page.cursor, truncated: page.truncated, capturing: this.capturing };
  }
}
