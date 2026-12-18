// The batch read model of GET /api/batches and GET /api/batches/:id
// (bulk-actions spec 2.2). The list leaves the items out.

import type { BatchAction, BatchItemState, BatchState } from "@antidetect/contracts";

export interface BatchItemDto {
  seq: number;
  profileId: string | null;
  // The CSV line number, else null.
  row: number | null;
  label: string;
  state: BatchItemState;
  code: string | null;
  message: string | null;
  resultProfileId: string | null;
  // "type host:port", never a username or a password.
  proxy: string | null;
}

export interface BatchSummaryDto {
  id: string;
  action: BatchAction;
  state: BatchState;
  createdAt: string;
  finishedAt: string | null;
  params: Record<string, unknown>;
  total: number;
  counts: Record<BatchItemState, number>;
}

export interface BatchDto extends BatchSummaryDto {
  items: BatchItemDto[];
}

export interface StartBatchRequest {
  action: BatchAction;
  profileIds?: string[];
  params?: Record<string, unknown>;
}
