// Shared names and limits of the batch jobs. The values come from the bulk-actions
// spec (docs/specs/2026-11-22-bulk-actions.md, sections 2.2, 2.5, 2.6 and 2.9).

export const BATCH_ACTIONS = [
  "createFromCsv",
  "createMany",
  "launch",
  "stop",
  "delete",
  "clone",
  "selfTest",
  "assignProxy",
  "move",
  "tags",
  "restore",
] as const;
export type BatchAction = (typeof BATCH_ACTIONS)[number];

export const BATCH_STATES = ["running", "cancelling", "finished", "cancelled", "interrupted"] as const;
export type BatchState = (typeof BATCH_STATES)[number];

export const BATCH_ITEM_STATES = [
  "queued",
  "running",
  "done",
  "failed",
  "skipped",
  "cancelled",
  "interrupted",
] as const;
export type BatchItemState = (typeof BATCH_ITEM_STATES)[number];

export const PROXY_ASSIGN_MODES = ["each", "roundRobin", "shared", "provider", "none"] as const;
export type ProxyAssignMode = (typeof PROXY_ASSIGN_MODES)[number];

export const BATCH_MAX_ITEMS = 1000;
export const CSV_MAX_BYTES = 2 * 1024 * 1024;
export const NOTES_MAX_CHARS = 4000;
export const PROFILE_NAME_MAX_CHARS = 120;

// Launches in flight per batch: the `bulkLaunchConcurrency` setting and its range.
export const BULK_LAUNCH_CONCURRENCY = { default: 2, min: 1, max: 6 } as const;
export const BULK_STOP_CONCURRENCY = 8;
// Below this much available memory a launch item fails `low_memory`.
export const LOW_MEMORY_BYTES = 1.5 * 1024 ** 3;

export const CSV_COLUMNS = [
  "name",
  "group",
  "device",
  "proxy",
  "locale",
  "start_pages",
  "tags",
  "notes",
  "cookies_file",
] as const;
export type CsvColumn = (typeof CSV_COLUMNS)[number];

// "Retry failed" exists for these. The core keeps no CSV text and no proxy line.
export const RETRYABLE_ACTIONS: readonly BatchAction[] = [
  "launch",
  "stop",
  "delete",
  "clone",
  "selfTest",
  "move",
  "tags",
  "restore",
];

// Finished batches kept. A batch start prunes the older ones.
export const BATCH_RETENTION = 20;
