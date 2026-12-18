// The clicks on "Proxy for this tab" in the tab menu of a browser (tab-and-domain-proxy spec
// 2.10). The core holds each read until a click comes. The windows of one browser share a Web
// Lock, so one of them reads and one dialog opens.

import { useEffect, useRef } from "react";
import type { CoreClient } from "../api/client.ts";
import type { TabProxyRequestEvent } from "../api/types.ts";
import { useCoreClient } from "./CoreClientContext.tsx";

export const READER_LOCK = "antidetect-tab-proxy-requests";
export const REQUEST_WAIT_MS = 25_000;
export const REQUEST_RETRY_MS = 5_000;
// A core that stops answers each held read at once, so an empty answer this fast is no real wait.
const SHORTEST_WAIT_MS = 1_000;

type OnRequest = (request: TabProxyRequestEvent) => void;

export function useTabProxyRequests(open: OnRequest): void {
  const client = useCoreClient();
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const stop = new AbortController();
    const read = () => readRequests(client, stop.signal, (request) => latest.current(request));
    asOnlyReader(stop.signal, read).catch((caught: unknown) => {
      if (!stop.signal.aborted) console.error("The app does not read the tab proxy requests:", caught);
    });
    return () => stop.abort();
  }, [client]);
}

async function asOnlyReader(signal: AbortSignal, read: () => Promise<void>): Promise<void> {
  // Absent on a page that is not a secure context. Such a window reads with no lock.
  const locks = (navigator as { locks?: LockManager }).locks;
  if (locks === undefined) return read();
  await locks.request(READER_LOCK, { signal }, read);
}

// The first read has no cursor, so it answers no click from before this window. A failed read
// forgets the cursor, because a core that started again counts from the start.
async function readRequests(client: CoreClient, signal: AbortSignal, onRequest: OnRequest): Promise<void> {
  let since: number | undefined;
  let failing = false;
  while (!signal.aborted) {
    const started = Date.now();
    try {
      const page = await client.readTabProxyRequests(since === undefined ? {} : { since, waitMs: REQUEST_WAIT_MS }, signal);
      if (signal.aborted) return;
      const held = since !== undefined;
      since = page.cursor;
      failing = false;
      // One dialog shows at a time, so the last click counts.
      const newest = page.events.at(-1);
      if (newest !== undefined) onRequest(newest);
      else if (held && Date.now() - started < SHORTEST_WAIT_MS) await pause(SHORTEST_WAIT_MS, signal);
    } catch (caught) {
      if (signal.aborted) return;
      if (!failing) console.error("Cannot read the tab proxy requests of the core:", caught);
      failing = true;
      since = undefined;
      await pause(REQUEST_RETRY_MS, signal);
    }
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end);
  });
}
