// The store catalog service (extensions-marketplace spec 2.3 to 2.5): the popular list, the
// store search, the store icons and the icon of a staged package. Each /api/store route and the
// stage icon route is one call here.

import { join } from "node:path";
import type { Db } from "@antidetect/profiles";
import { notFound } from "../errors.ts";
import type { ExtensionIcon } from "../extensionLibrary.ts";
import type { ExtensionStager } from "../extensionStager.ts";
import { parseDetailPage } from "./detailPageParser.ts";
import { readPackageIcon } from "./packageIcon.ts";
import { loadPopularExtensions, type PopularEntry } from "./popularExtensions.ts";
import { createStoreIconCache, type StoreIcon } from "./storeIconCache.ts";
import type { PopularListing, StoreListing, StoreListings } from "./storeListing.ts";
import { StoreListingStore } from "./storeListingStore.ts";
import { createStorePageClient } from "./storePageClient.ts";
import type { StoreDeadlines } from "./storeRequest.ts";
import { createStoreSearch } from "./storeSearch.ts";

export interface StoreCatalog {
  popular(): StoreListings<PopularListing>;
  search(text: string): Promise<StoreListings>;
  icon(id: string): Promise<StoreIcon>;
  // The manifest icon of the package that a stage holds.
  stagedIcon(stageId: string): Promise<ExtensionIcon>;
}

export interface StoreCatalogDeps {
  db: Db;
  // <dataDir>/extensions (profile-extensions spec 2.4).
  libraryDir: string;
  // The ids of the library entries.
  installedIds: () => ReadonlySet<string>;
  readStaged: ExtensionStager["readStaged"];
  // The Chrome version of the newest installed engine. It throws when none is installed.
  chromeVersion: () => string;
  now?: () => Date;
  popular?: PopularEntry[];
  // A test passes its fake hosts and short deadlines.
  storeUrl?: string;
  iconOrigin?: string;
  deadlines?: StoreDeadlines;
}

export function createStoreCatalog(deps: StoreCatalogDeps): StoreCatalog {
  const now = deps.now ?? (() => new Date());
  const popular = deps.popular ?? loadPopularExtensions();
  const popularIcons = new Map(popular.map((entry) => [entry.id, entry.iconUrl]));
  const listings = new StoreListingStore(deps.db);
  const pages = createStorePageClient({
    chromeVersion: deps.chromeVersion,
    ...(deps.storeUrl ? { baseUrl: deps.storeUrl } : {}),
    ...(deps.deadlines ? { deadlines: deps.deadlines } : {}),
  });
  const search = createStoreSearch({ pages, listings, now });

  async function detailIconUrl(id: string): Promise<string | null> {
    const detail = parseDetailPage(await pages.detailPage(id));
    if (detail === null) return null;
    listings.save([{ id, ...detail, users: null, rating: null, ratingCount: null }], now().toISOString());
    return detail.iconUrl;
  }

  const icons = createStoreIconCache({
    dir: join(deps.libraryDir, ".store-icons"),
    knownIconUrl: (id) => popularIcons.get(id) ?? listings.get(id)?.iconUrl ?? null,
    detailIconUrl,
    chromeVersion: deps.chromeVersion,
    now,
    ...(deps.iconOrigin ? { iconOrigin: deps.iconOrigin } : {}),
    ...(deps.deadlines ? { deadlines: deps.deadlines } : {}),
  });

  return {
    popular() {
      const installed = deps.installedIds();
      return {
        items: popular.map(({ id, name, description, category }) => ({
          id,
          name,
          description,
          category,
          users: null,
          rating: null,
          ratingCount: null,
          installed: installed.has(id),
        })),
      };
    },

    async search(text) {
      const results = await search.search(text);
      const installed = deps.installedIds();
      return {
        items: results.map(
          ({ id, name, description, users, rating, ratingCount }): StoreListing => ({
            id,
            name,
            description,
            users,
            rating,
            ratingCount,
            installed: installed.has(id),
          }),
        ),
      };
    },

    icon: (id) => icons.icon(id),

    async stagedIcon(stageId) {
      const staged = await deps.readStaged(stageId);
      if (staged === null) throw notFound(`no stage ${stageId}; it is gone or older than one hour`);
      return readPackageIcon(staged.packageDir, staged.facts?.iconPath ?? null, `stage ${stageId}`);
    },
  };
}
