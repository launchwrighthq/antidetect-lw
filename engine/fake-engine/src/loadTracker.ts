// The page lifecycle of browser-client spec 2.6: the frame event ring, the
// main-frame LoadState and the waits on it. idle counts the requests in
// flight; the fake has no 500 ms quiet window, so idle turns true at once.

import {
  FRAME_EVENT_RING_ENTRIES,
  type CursorParams,
  type FrameEvent,
  type LoadPhase,
  type LoadState,
  type ReadFrameEventsResult,
  type WaitForLoadStateParams,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import type { TrafficObserver } from "./pageTraffic.ts";
import { SeqRing } from "./seqRing.ts";

const PHASE_ORDER: LoadPhase[] = ["commit", "domcontentloaded", "load"];

export type FrameEventInput = Omit<FrameEvent, "seq" | "timestamp">;

interface Waiter {
  params: WaitForLoadStateParams;
  resolve: (state: LoadState) => void;
  reject: (error: EngineRpcError) => void;
  timer: NodeJS.Timeout;
}

export class LoadTracker implements TrafficObserver {
  private readonly events = new SeqRing<FrameEvent>(FRAME_EVENT_RING_ENTRIES);
  private readonly waiters = new Set<Waiter>();
  private seq = 0;
  private inFlight = 0;
  private current: LoadState = { navigationCount: 0, url: "about:blank", phase: "load", idle: true };

  constructor(private readonly now: () => number) {}

  record(event: FrameEventInput): void {
    this.seq += 1;
    this.events.push({ ...event, seq: this.seq, timestamp: this.now() });
  }

  // A cross-document commit of the main frame. An error page passes counted false.
  mainCommitted(url: string, status: number | undefined, counted: boolean): void {
    const next: LoadState = { navigationCount: this.current.navigationCount + (counted ? 1 : 0), url, phase: "commit", idle: this.inFlight === 0 };
    if (status !== undefined) next.status = status;
    if (this.current.lastNetError !== undefined) next.lastNetError = this.current.lastNetError;
    this.current = next;
    this.notify();
  }

  mainPhase(phase: LoadPhase): void {
    this.current.phase = phase;
    this.notify();
  }

  // Every waiter fails, as the navigation it may wait for did not commit.
  mainFailed(url: string, netError: string): void {
    this.current.lastNetError = netError;
    for (const waiter of [...this.waiters]) {
      this.drop(waiter);
      waiter.reject(new EngineRpcError("navigation_failed", `navigation to ${url} failed: ${netError}`));
    }
  }

  state(): LoadState {
    return { ...this.current };
  }

  readEvents(params: CursorParams): ReadFrameEventsResult {
    const page = this.events.read(params);
    return { events: page.entries.map((event) => ({ ...event })), cursor: page.cursor, truncated: page.truncated };
  }

  wait(params: WaitForLoadStateParams): Promise<LoadState> {
    if (this.reached(params)) return Promise.resolve(this.state());
    const wanted = params.minNavigationCount === undefined ? params.state : `${params.state} after navigation ${params.minNavigationCount}`;
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        params,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          reject(new EngineRpcError("timeout", `waitForLoadState ${wanted} timed out after ${params.timeoutMs} ms`));
        }, params.timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  started(): void {
    this.inFlight += 1;
    this.current.idle = false;
  }

  finished(): void {
    this.inFlight = Math.max(this.inFlight - 1, 0);
    this.current.idle = this.inFlight === 0;
    this.notify();
  }

  // launch and close start a fresh tab.
  reset(): void {
    for (const waiter of [...this.waiters]) {
      this.drop(waiter);
      waiter.reject(new EngineRpcError("not_launched", "the engine closed during waitForLoadState"));
    }
    this.events.clear();
    this.inFlight = 0;
    this.current = { navigationCount: 0, url: "about:blank", phase: "load", idle: true };
  }

  private reached(params: WaitForLoadStateParams): boolean {
    if (params.minNavigationCount !== undefined && this.current.navigationCount < params.minNavigationCount) return false;
    if (params.state === "networkidle") return this.current.phase === "load" && this.current.idle;
    return PHASE_ORDER.indexOf(this.current.phase) >= PHASE_ORDER.indexOf(params.state);
  }

  private notify(): void {
    for (const waiter of [...this.waiters]) {
      if (!this.reached(waiter.params)) continue;
      this.drop(waiter);
      waiter.resolve(this.state());
    }
  }

  private drop(waiter: Waiter): void {
    clearTimeout(waiter.timer);
    this.waiters.delete(waiter);
  }
}
