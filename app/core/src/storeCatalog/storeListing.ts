// The store listing DTOs of extensions-marketplace spec 2.3 and 2.4.

export const STORE_CATEGORIES = ["wallets", "passwords", "privacy", "tools"] as const;
export type StoreCategory = (typeof STORE_CATEGORIES)[number];

export interface StoreListing {
  // The Chrome extension id.
  id: string;
  name: string;
  description: string;
  // Null when the store page does not give the value.
  users: number | null;
  rating: number | null;
  ratingCount: number | null;
  // True when the library holds the id.
  installed: boolean;
}

export interface PopularListing extends StoreListing {
  category: StoreCategory;
}

export interface StoreListings<T extends StoreListing = StoreListing> {
  items: T[];
}
