// The store grid of the Extensions screen (marketplace spec 2.2, D1). With no search text it
// shows the popular list of the core and the category chips. With a search text it shows the
// store results, "No extension matches", or the failure with Try again.

import { useState, type ReactNode } from "react";
import type { PopularStoreListing, StoreListing } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useAsync } from "../../app/useAsync.ts";
import { Banner } from "../../ui/layout.tsx";
import { CategoryChips, type CategoryFilter } from "./CategoryChips.tsx";
import { StoreCard } from "./StoreCard.tsx";
import { useStoreSearch } from "./useStoreSearch.ts";

export const STORE_NETWORK_LINE =
  "Store search, icons and downloads use this computer's connection, not a profile proxy.";

export interface StoreSectionProps {
  // The search text, or null for the popular list.
  query: string | null;
  libraryIds: ReadonlySet<string>;
  onInstall(listing: StoreListing): void;
}

export function StoreSection({ query, libraryIds, onInstall }: StoreSectionProps) {
  const client = useCoreClient();
  const popular = useAsync<PopularStoreListing[]>(() => client.listPopularExtensions(), [client]);
  const { search, retry } = useStoreSearch(query);
  const [category, setCategory] = useState<CategoryFilter>("all");

  function grid(items: StoreListing[]): ReactNode {
    return (
      <ul className="ext-grid">
        {items.map((listing) => (
          <StoreCard key={listing.id} listing={listing} installed={libraryIds.has(listing.id)} onInstall={onInstall} />
        ))}
      </ul>
    );
  }

  function popularBody(): ReactNode {
    const { state } = popular;
    if (state.status === "loading") return <StoreStatus>Loading popular extensions</StoreStatus>;
    if (state.status === "error") return <StoreFailure message={state.error.message} onRetry={popular.reload} />;
    return grid(state.data.filter((listing) => category === "all" || listing.category === category));
  }

  function searchBody(): ReactNode {
    if (search.status === "idle") return null;
    if (search.status === "loading") return <StoreStatus>Searching the Chrome Web Store</StoreStatus>;
    if (search.status === "error") return <StoreFailure message={search.message} onRetry={retry} />;
    if (search.items.length === 0) return <StoreStatus>No extension matches {search.query}.</StoreStatus>;
    return grid(search.items);
  }

  return (
    <section className="section" aria-label="Chrome Web Store">
      <div className="ext-store-head">
        <h2>{query === null ? "Popular" : `Results for ${query}`}</h2>
        {query === null ? <CategoryChips value={category} onChange={setCategory} /> : null}
      </div>
      {query === null ? popularBody() : searchBody()}
      <p className="ext-footnote">{STORE_NETWORK_LINE}</p>
    </section>
  );
}

function StoreStatus({ children }: { children: ReactNode }) {
  return (
    <p className="ext-dialog-lead" role="status">
      {children}
    </p>
  );
}

function StoreFailure({ message, onRetry }: { message: string; onRetry(): void }) {
  return (
    <Banner tone="danger">
      <div className="ext-banner-line">
        <span>{message}</span>
        <button type="button" className="ext-link" onClick={onRetry}>
          Try again
        </button>
      </div>
    </Banner>
  );
}
