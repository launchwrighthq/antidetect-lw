// Download access on the engine IPC. The engine installs a download manager
// delegate; with a policy armed it records each download and holds or saves its
// bytes. engine-ipc.md documents each method and limit. The network capture
// skips a download, so this is a separate subsystem with its own records and
// its own body read.

import type { UrlGlob } from "./engineCapture.ts";

const KIB = 1024;
const MIB = 1024 * KIB;

export const DOWNLOAD_LIMITS = {
  maxDownloadBytesDefault: 64 * MIB,
  maxDownloadBytesMax: 256 * MIB,
  bodyChunkBytesMax: 4 * MIB,
  recordRing: 200,
  readLimitDefault: 500,
} as const;

// memory holds the bytes with no disk. save writes them under a folder. default
// keeps the stock save to the profile folder, with no record.
export type DownloadPolicyKind = "memory" | "save" | "default";

export type DownloadState = "started" | "receiving" | "complete" | "interrupted" | "canceled";

export interface DownloadRecord {
  downloadId: string;
  // The seq of the last change of this record. A later read returns it again
  // after a change, so a reader merges records by downloadId.
  seq: number;
  // The final URL after redirects.
  url: string;
  suggestedFilename: string;
  mimeType: string;
  // The announced size, or null when the server sent no Content-Length.
  totalBytes: number | null;
  receivedBytes: number;
  state: DownloadState;
  // The rule the download took, or null for the launch proxy.
  proxyRule: string | null;
  // The file path under save, else null.
  savedPath: string | null;
  // The flag reason when the browser flagged it, else null.
  danger: string | null;
  // Milliseconds since the Unix epoch. endedAt is null until the download ends.
  startedAt: number;
  endedAt: number | null;
}

export interface SetDownloadPolicyParams {
  policy: DownloadPolicyKind;
  folder?: string;
  filename?: string;
  overwrite?: boolean;
  maxDownloadBytes?: number;
  acceptDanger?: boolean;
}

export interface SetDownloadPolicyResult {
  policy: DownloadPolicyKind;
}

// url is required. The policy fields are optional, for a session that armed no
// policy yet.
export interface StartDownloadParams extends Partial<SetDownloadPolicyParams> {
  url: string;
}

export interface StartDownloadResult {
  downloadId: string;
}

export interface ReadDownloadsParams {
  since?: number;
  limit?: number;
}

export interface ReadDownloadsResult {
  downloads: DownloadRecord[];
  cursor: number;
  truncated: boolean;
}

export interface ReadDownloadBodyParams {
  downloadId: string;
  offset?: number;
  length?: number;
}

export interface DownloadBodyChunk {
  downloadId: string;
  offset: number;
  // Bytes in this chunk, and decoded bytes held for the whole download.
  size: number;
  totalSize: number;
  dataBase64: string;
  // True when offset + size reaches totalSize and the download no longer grows.
  eof: boolean;
}

// url is a glob the final URL must match. The wait matches the first download
// that starts after the call, and returns at complete or at waitMs.
export interface DownloadWaitParams {
  since?: number;
  url?: UrlGlob;
  waitMs: number;
}

export interface DownloadWaitResult {
  download: DownloadRecord;
}
