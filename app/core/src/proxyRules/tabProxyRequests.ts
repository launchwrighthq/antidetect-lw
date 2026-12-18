// The clicks on "Proxy for this tab" in the tab menu of the running browsers
// (tab-and-domain-proxy spec 2.10). One long-poll loop per session reads them from its engine,
// and GET /api/tab-proxy-requests gives them to the app, which opens the dialog on that tab.
// Only this process can reach its own engines, and an old click has no use after a restart, so
// the events stay in process memory (instance-agnostic).

import type { TabId } from "@antidetect/contracts";
import { badRequest } from "../errors.ts";
import { lacksEngineMethod } from "../extensionEngineGate.ts";
import type { LaunchedSession } from "../sessionManager.ts";
import { messageOf } from "./ruleErrors.ts";

export const TAB_PROXY_WAIT_MS = 25_000;
const RING_SIZE = 64;
// The socket of an engine that crashed closes a moment before its session ends.
const EXIT_SETTLE_MS = 1000;

export interface TabProxyRequestEvent {
  seq: number;
  at: number;
  profileId: string;
  tab: TabId;
  activationToken?: string;
}

export interface TabProxyRequestPage {
  events: TabProxyRequestEvent[];
  cursor: number;
}

export interface TabProxyRequestsDeps {
  isLive: (session: LaunchedSession) => boolean;
  log: (line: string) => void;
  waitMs?: number;
}

export interface TabProxyRequests {
  // Reads the clicks of the session until it ends.
  watch(session: LaunchedSession): void;
  // No since answers the newest cursor with no event. signal ends the wait early.
  read(query: { since?: number; waitMs?: number }, signal?: AbortSignal): Promise<TabProxyRequestPage>;
  // Answers every open read, for the stop of the core.
  close(): void;
}

// A query value, or undefined when absent.
export function queryNumber(value: unknown, name: string, max: number): number | undefined {
  if (value === undefined) return undefined;
  const number = typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : NaN;
  if (number <= max) return number;
  throw badRequest(`${name} is not a whole number from 0 to ${max}`);
}

export function createTabProxyRequests(deps: TabProxyRequestsDeps): TabProxyRequests {
  const waitMs = deps.waitMs ?? TAB_PROXY_WAIT_MS;
  let ring: TabProxyRequestEvent[] = [];
  let cursor = 0;
  let closed = false;
  const waiters = new Set<() => void>();

  function push(event: Omit<TabProxyRequestEvent, "seq">): void {
    cursor += 1;
    ring = [...ring, { seq: cursor, ...event }].slice(-RING_SIZE);
    for (const wake of [...waiters]) wake();
  }

  function nextEvent(ms: number, signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve) => {
      const wake = (): void => {
        clearTimeout(timer);
        waiters.delete(wake);
        signal?.removeEventListener("abort", wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      waiters.add(wake);
      signal?.addEventListener("abort", wake, { once: true });
    });
  }

  async function readLoop(session: LaunchedSession): Promise<void> {
    let since = 0;
    try {
      while (deps.isLive(session)) {
        const result = await session.automation.readTabProxyRequests({ since, waitMs });
        since = result.cursor;
        for (const { at, tab, activationToken } of result.events) {
          push({ at, profileId: session.profileId, tab, ...(activationToken === undefined ? {} : { activationToken }) });
        }
      }
    } catch (error) {
      // A read in flight fails when its engine stops, and an older engine has no such menu item.
      if (lacksEngineMethod(error)) return;
      await new Promise((resolve) => setTimeout(resolve, EXIT_SETTLE_MS).unref());
      if (deps.isLive(session)) deps.log(`proxy rules: the tab menu loop of profile ${session.profileId} ended: ${messageOf(error)}`);
    }
  }

  return {
    watch: (session) => void readLoop(session),
    async read(query, signal) {
      const { since } = query;
      if (since === undefined) return { events: [], cursor };
      // A cursor of an earlier core run is above ours, so it reads from the start.
      const after = since > cursor ? 0 : since;
      if (cursor <= after && !closed && !signal?.aborted) await nextEvent(query.waitMs ?? 0, signal);
      return { events: ring.filter((event) => event.seq > after), cursor };
    },
    close() {
      closed = true;
      for (const wake of [...waiters]) wake();
    },
  };
}
