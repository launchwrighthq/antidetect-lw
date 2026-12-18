// Capture: a running network capture of the profile (browser-client spec 2.2, 2.3, D1).

import { badResult, field, withoutNone, type ToolDriver } from "./driver.ts";
import { Request } from "./network.ts";
import type { CapturedRequest } from "./types/results.ts";
import { decodeBase64, isRecord } from "./values.ts";

const READ_LIMIT = 2000;
const CHUNK_BYTES = 4 * 1024 * 1024;

export interface CaptureReadOptions {
  since?: number;
  urls?: readonly string[];
}

/**
 * requests() merges the entries of each request by requestId; cursor is the highest seq read,
 * to pass as since on the next call. `await using` stops the capture on exit.
 */
export class Capture {
  readonly startedAt: number;
  cursor = 0;
  truncated = false;
  readonly #driver: ToolDriver;
  #stopped = false;

  constructor(driver: ToolDriver, startedAt: number) {
    this.startedAt = startedAt;
    this.#driver = driver;
  }

  async requests(options: CaptureReadOptions = {}): Promise<Request[]> {
    const merged = new Map<string, CapturedRequest>();
    let cursor = options.since;
    for (;;) {
      const args = withoutNone({ since: cursor, limit: READ_LIMIT, urls: options.urls === undefined ? undefined : [...options.urls] });
      const result = await this.#driver._tool("read_captured_requests", args);
      const entries = field<CapturedRequest[]>(result, "requests", "read_captured_requests");
      this.truncated = this.truncated || (isRecord(result) && Boolean(result.truncated));
      for (const entry of entries) {
        merged.delete(entry.requestId);
        merged.set(entry.requestId, entry);
      }
      if (entries.length === 0) break;
      cursor = field<number>(result, "cursor", "read_captured_requests");
      this.cursor = Math.max(this.cursor, cursor);
      if (entries.length < READ_LIMIT) break;
    }
    return [...merged.values()].map((entry) => new Request(entry, () => this.body(entry.requestId)));
  }

  /** The decoded response body. A body still in capturing state returns the bytes held. */
  async body(requestId: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let offset = 0;
    for (;;) {
      const chunk = await this.#driver._tool("read_response_body", { requestId, offset, length: CHUNK_BYTES });
      if (!isRecord(chunk) || !Number.isInteger(chunk.size)) throw badResult("read_response_body", chunk);
      const size = chunk.size as number;
      chunks.push(decodeBase64(chunk.dataBase64, "read_response_body"));
      offset += size;
      if (chunk.eof || size === 0) return Buffer.concat(chunks);
    }
  }

  async stop(): Promise<void> {
    await this.#driver._tool("stop_network_capture", {});
    this.#stopped = true;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (!this.#stopped) await this.stop();
  }
}
