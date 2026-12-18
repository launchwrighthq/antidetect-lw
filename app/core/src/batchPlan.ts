// The contract between a batch planner and the batch runner (bulk-actions spec
// 2.2 to 2.5). A planner validates the whole request and throws an HttpError
// before any write. The runner records each `skip` item as skipped at start and
// calls run() for the rest; a thrown error ends the item failed.

import type { CoreApi, CoreContext } from "./coreApi.ts";

export interface ItemOutcome {
  resultProfileId?: string | null;
  message?: string | null;
}

export interface PlannedItem {
  profileId: string | null;
  row: number | null;
  label: string;
  proxyLabel: string | null;
  skip?: { code: string; message: string };
  run(): Promise<ItemOutcome>;
}

export interface BatchPlan {
  items: PlannedItem[];
  // The params the batch row keeps. The store scrubs secrets again before it writes.
  storedParams: Record<string, unknown>;
  // True for Stop all, which stops a profile that a cancelled launch batch still
  // holds (stop-all-restore 2.2). Absent, a held profile is skipped (D19).
  ignoreHeld?: true;
}

// The tag and start-page service of profile-organisation. Absent until it lands (D16).
export interface OrganisationPort {
  listTags(): Promise<Array<{ id: string; name: string }>>;
  createTag(input: { name: string }): Promise<{ id: string; name: string }>;
  assignTag(tagId: string, profileIds: string[], mode: "add" | "remove"): Promise<number>;
  writeStartPages(profileId: string, urls: string[]): Promise<void>;
}

// The cookies import of cookie-import-export. Absent until it lands (D16).
export interface CookieImportPort {
  importCookiesFile(profileId: string, path: string): Promise<void>;
}

export interface BatchDeps {
  api: CoreApi;
  ctx: CoreContext;
  organisation?: OrganisationPort;
  cookies?: CookieImportPort;
  availableMemoryBytes(): Promise<number>;
}
