// Store search (extensions-marketplace spec 2.4): one search page per query, its results saved
// to store_listings, and a cache of the answers. The cache is process memory that each core
// process rebuilds. A miss only costs one more page request, so no answer depends on it.

import { unprocessable } from "../errors.ts";
import { parseSearchPage, type ParsedListing } from "./searchPageParser.ts";
import type { StoreListingStore } from "./storeListingStore.ts";
import type { StorePageClient } from "./storePageClient.ts";

export const SEARCH_MAX_ITEMS = 30;
export const SEARCH_CACHE_MS = 60_000;
export const SEARCH_CACHE_QUERIES = 50;
const QUERY_MIN_LENGTH = 2;
const QUERY_MAX_LENGTH = 100;

export interface StoreSearchDeps {
  pages: Pick<StorePageClient, "searchPage">;
  listings: Pick<StoreListingStore, "save">;
  now: () => Date;
}

export interface StoreSearch {
  search(text: string): Promise<ParsedListing[]>;
}

interface CachedAnswer {
  at: number;
  results: ParsedListing[];
}

function validQuery(text: unknown): string {
  const query = typeof text === "string" ? text.trim() : "";
  if (query.length < QUERY_MIN_LENGTH || query.length > QUERY_MAX_LENGTH) {
    throw unprocessable(`the query q has ${query.length} characters; send ${QUERY_MIN_LENGTH} to ${QUERY_MAX_LENGTH}`, {
      code: "invalid_query",
    });
  }
  return query;
}

export function createStoreSearch(deps: StoreSearchDeps): StoreSearch {
  // In insertion order, so the first key is the oldest answer.
  const cache = new Map<string, CachedAnswer>();

  function remember(query: string, answer: CachedAnswer): void {
    cache.delete(query);
    cache.set(query, answer);
    const oldest = cache.keys().next();
    if (cache.size > SEARCH_CACHE_QUERIES && !oldest.done) cache.delete(oldest.value);
  }

  return {
    async search(text) {
      const query = validQuery(text);
      const cached = cache.get(query);
      if (cached && deps.now().getTime() - cached.at < SEARCH_CACHE_MS) return cached.results;
      const results = parseSearchPage(await deps.pages.searchPage(query)).slice(0, SEARCH_MAX_ITEMS);
      const fetchedAt = deps.now();
      deps.listings.save(results, fetchedAt.toISOString());
      remember(query, { at: fetchedAt.getTime(), results });
      return results;
    },
  };
}
