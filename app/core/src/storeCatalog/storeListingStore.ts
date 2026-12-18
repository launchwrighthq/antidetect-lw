// The store_listings table (extensions-marketplace spec 2.5): what a store page said about an
// extension, so the icon route of any core process knows the icon URL of an id.

import type { Db } from "@antidetect/profiles";

export interface StoreListingRecord {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  users: number | null;
  rating: number | null;
  ratingCount: number | null;
}

export interface StoreListingRow extends StoreListingRecord {
  fetchedAt: string;
}

interface StoreListingDbRow {
  id: string;
  name: string;
  description: string;
  icon_url: string | null;
  users: number | null;
  rating: number | null;
  rating_count: number | null;
  fetched_at: string;
}

// A page that does not give a value keeps the value of an earlier page.
const UPSERT = `
  INSERT INTO store_listings (id, name, description, icon_url, users, rating, rating_count, fetched_at)
  VALUES (@id, @name, @description, @iconUrl, @users, @rating, @ratingCount, @fetchedAt)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    description = excluded.description,
    icon_url = COALESCE(excluded.icon_url, icon_url),
    users = COALESCE(excluded.users, users),
    rating = COALESCE(excluded.rating, rating),
    rating_count = COALESCE(excluded.rating_count, rating_count),
    fetched_at = excluded.fetched_at`;

export class StoreListingStore {
  constructor(private readonly db: Db) {}

  save(records: StoreListingRecord[], fetchedAt: string): void {
    const upsert = this.db.prepare(UPSERT);
    this.db.transaction(() => {
      for (const record of records) upsert.run({ ...record, fetchedAt });
    })();
  }

  get(id: string): StoreListingRow | null {
    const row = this.db.prepare("SELECT * FROM store_listings WHERE id = ?").get(id) as StoreListingDbRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      iconUrl: row.icon_url,
      users: row.users,
      rating: row.rating,
      ratingCount: row.rating_count,
      fetchedAt: row.fetched_at,
    };
  }
}
