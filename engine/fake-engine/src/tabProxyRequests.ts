// The clicks on "Proxy for this tab" in the tab menu (tab-and-domain-proxy
// spec 2.10). A person clicks it in the real engine. Here the test-only
// request FAKE_TAB_PROXY_MENU_METHOD does.

import type { ReadTabProxyRequestsParams, ReadTabProxyRequestsResult, TabId, TabProxyRequest } from "@antidetect/contracts";
import { SeqFeed } from "./seqFeed.ts";

export const TAB_PROXY_REQUEST_RING_ENTRIES = 64;

// It is not in ENGINE_METHODS.
export const FAKE_TAB_PROXY_MENU_METHOD = "fakeTabProxyMenu";

export class TabProxyRequests {
  private readonly feed: SeqFeed<TabProxyRequest>;

  constructor(now: () => number) {
    this.feed = new SeqFeed<TabProxyRequest>(TAB_PROXY_REQUEST_RING_ENTRIES, now);
  }

  click(tab: TabId, activationToken?: string): void {
    this.feed.append(activationToken === undefined ? { tab } : { tab, activationToken });
  }

  read(params: ReadTabProxyRequestsParams): Promise<ReadTabProxyRequestsResult> {
    return this.feed.read(params);
  }

  reset(): void {
    this.feed.reset();
  }
}
