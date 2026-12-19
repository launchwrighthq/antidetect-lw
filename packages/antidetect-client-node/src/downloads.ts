// Downloads: the download subsystem of the profile. The handle holds the
// armed policy and sends each call over a tool, the way Capture drives a network capture. start
// issues a download and returns its record, body reads the bytes in 4 MiB chunks, waitFor blocks
// for the next download, and cancel stops one.

import { badResult, field, withoutNone, type ToolDriver } from "./driver.ts";
import type { DownloadBodyChunk, DownloadRecord } from "./types/results.ts";
import { decodeBase64, isRecord } from "./values.ts";

const CHUNK_BYTES = 4 * 1024 * 1024;
const READ_LIMIT = 500;

export type DownloadPolicyKind = "memory" | "save" | "default";

export interface DownloadPolicyOptions {
  folder?: string;
  filename?: string;
  overwrite?: boolean;
  maxDownloadBytes?: number;
  acceptDanger?: boolean;
}

export interface StartDownloadOptions extends DownloadPolicyOptions {
  policy?: DownloadPolicyKind;
}

export interface DownloadListOptions {
  since?: number;
  limit?: number;
}

export interface DownloadWaitOptions {
  url?: string;
  since?: number;
  waitMs?: number;
}

interface ArmedPolicy extends DownloadPolicyOptions {
  policy: DownloadPolicyKind;
}

const WAIT_MS_DEFAULT = 30000;

/**
 * setPolicy arms the memory, save or default policy on the handle, and start applies it. list
 * merges the records by downloadId; cursor is the highest seq read, to pass as since on the next
 * call. body reads the full bytes of a download, and cancel stops one.
 */
export class Downloads {
  cursor = 0;
  truncated = false;
  readonly #driver: ToolDriver;
  #policy: ArmedPolicy;

  constructor(driver: ToolDriver, policy: DownloadPolicyKind = "memory", options: DownloadPolicyOptions = {}) {
    this.#driver = driver;
    this.#policy = { policy, ...options };
  }

  /** Arm the policy for the next downloads of the handle. A later call replaces it. */
  setPolicy(policy: DownloadPolicyKind, options: DownloadPolicyOptions = {}): void {
    this.#policy = { policy, ...options };
  }

  /** Start a download of url with the armed policy, or the policy of options, and return its record. */
  async start(url: string, options: StartDownloadOptions = {}): Promise<DownloadRecord> {
    const policy: ArmedPolicy = { ...this.#policy, ...options };
    const folder = policy.policy === "save" ? policy.folder : options.folder;
    if (folder !== undefined) return this.#startSaved(url, folder, policy);
    const result = await this.#driver._tool("start_download", withoutNone({ url, maxDownloadBytes: policy.maxDownloadBytes }));
    return this.#recordOf(result);
  }

  /** The download records in seq order, each as a DownloadRecord. */
  async list(options: DownloadListOptions = {}): Promise<DownloadRecord[]> {
    const merged = new Map<string, DownloadRecord>();
    let cursor = options.since;
    const limit = options.limit ?? READ_LIMIT;
    for (;;) {
      const result = await this.#driver._tool("read_downloads", withoutNone({ since: cursor, limit }));
      const entries = field<DownloadRecord[]>(result, "downloads", "read_downloads");
      this.truncated = this.truncated || (isRecord(result) && Boolean(result.truncated));
      for (const entry of entries) {
        merged.delete(entry.downloadId);
        merged.set(entry.downloadId, entry);
      }
      if (entries.length === 0) break;
      cursor = field<number>(result, "cursor", "read_downloads");
      this.cursor = Math.max(this.cursor, cursor);
      if (entries.length < limit) break;
    }
    return [...merged.values()];
  }

  /** The full bytes of the download, read in 4 MiB chunks to eof. A download still arriving returns the bytes held. */
  async body(downloadId: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let offset = 0;
    for (;;) {
      const chunk = (await this.#driver._tool("read_download_body", { downloadId, offset, length: CHUNK_BYTES })) as DownloadBodyChunk;
      if (!isRecord(chunk) || !Number.isInteger(chunk.size)) throw badResult("read_download_body", chunk);
      chunks.push(decodeBase64(chunk.dataBase64, "read_download_body"));
      offset += chunk.size;
      if (chunk.eof || chunk.size === 0) return Buffer.concat(chunks);
    }
  }

  /** Wait for the first download that starts after this call and return its record. Arm it before the action that starts the download. */
  async waitFor(options: DownloadWaitOptions = {}): Promise<DownloadRecord> {
    const waitMs = options.waitMs ?? WAIT_MS_DEFAULT;
    const args = withoutNone({ url: options.url, since: options.since, wait_ms: waitMs });
    const result = await this.#driver._tool("wait_for_download", args, waitMs);
    return field<DownloadRecord>(result, "download", "wait_for_download");
  }

  /** Stop the download and drop its held body or its partial file. An unknown id throws NoSuchDownload. */
  async cancel(downloadId: string): Promise<void> {
    await this.#driver._tool("cancel_download", { downloadId });
  }

  async #startSaved(url: string, folder: string, policy: ArmedPolicy): Promise<DownloadRecord> {
    const args = withoutNone({ url, folder, filename: policy.filename, overwrite: policy.overwrite });
    const saved = await this.#driver._tool("save_download", args);
    const path = field<string>(saved, "path", "save_download");
    const records = await this.list();
    const record = records.filter((entry) => entry.savedPath === path).sort((a, b) => b.seq - a.seq)[0];
    if (record === undefined) throw badResult("save_download", saved);
    return record;
  }

  async #recordOf(result: unknown): Promise<DownloadRecord> {
    if (isRecord(result) && isRecord(result.download)) return result.download as unknown as DownloadRecord;
    if (isRecord(result) && typeof result.downloadId === "string") {
      const id = result.downloadId;
      const record = (await this.list()).find((entry) => entry.downloadId === id);
      if (record !== undefined) return record;
    }
    throw badResult("start_download", result);
  }
}
