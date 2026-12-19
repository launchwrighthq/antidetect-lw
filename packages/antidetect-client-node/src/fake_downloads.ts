// The download subsystem of a fake tab. It answers the tools the Downloads
// client sends: start_download, save_download, read_downloads, read_download_body, wait_for_download
// and cancel_download. A URL under /download names its content the way the fake engine does, so one
// contract test runs on the fake and on the fake-engine daemon. A streaming file arrives one part
// per read_download_body, so a reader sees a growing total before the end.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolArgs } from "./driver.ts";
import { AntidetectError, TimeoutError } from "./errors.ts";
import type { Handler } from "./fake_answers.ts";
import type { DownloadBodyChunk, DownloadRecord, DownloadState } from "./types/results.ts";
import { globMatches } from "./url_glob.ts";

const MAX_DOWNLOAD_BYTES_DEFAULT = 64 * 1024 * 1024;
const CHUNK_BYTES_MAX = 4 * 1024 * 1024;
const DANGEROUS_EXTENSIONS = new Set(["exe", "scr", "bat", "cmd", "com", "msi", "dll", "jar", "ps1"]);
const TERMINAL: ReadonlySet<DownloadState> = new Set(["complete", "interrupted", "canceled"]);

interface Content {
  suggestedFilename: string;
  mimeType: string;
  byteLength: number;
  danger: string | null;
  parts: number;
  readBytes: () => Buffer;
}

interface Live {
  record: DownloadRecord;
  content: Content;
  held: Buffer;
  savedPath: string | null;
  deliveredParts: number;
  startOrder: number;
  firstSeq: number;
}

function lastSegment(path: string): string {
  const segment = path.split("/").filter((part) => part !== "").at(-1);
  return segment === undefined || segment === "" ? "download" : segment;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
}

function textBody(filename: string, copies: number): Buffer {
  return Buffer.from(`fake download of ${filename}\n`.repeat(copies));
}

// The file a download URL serves, matching the fake engine's downloadContentFor. A name with "huge"
// or "large" sizes past the memory cap without allocating; "stream" arrives in parts; a dangerous
// extension carries a danger reason; any other URL gives a small text file.
function contentFor(url: string): Content {
  const filename = lastSegment(new URL(url).pathname);
  const lower = filename.toLowerCase();
  const danger = DANGEROUS_EXTENSIONS.has(extensionOf(filename)) ? "DANGEROUS_FILE" : null;
  if (lower.includes("huge") || lower.includes("large")) {
    const byteLength = MAX_DOWNLOAD_BYTES_DEFAULT + 1;
    return { suggestedFilename: filename, mimeType: "application/octet-stream", byteLength, danger, parts: 1, readBytes: () => Buffer.alloc(byteLength, "x") };
  }
  if (lower.includes("stream")) {
    const bytes = textBody(filename, 160);
    return { suggestedFilename: filename, mimeType: "text/plain", byteLength: bytes.length, danger, parts: 4, readBytes: () => bytes };
  }
  const bytes = textBody(filename, 8);
  return { suggestedFilename: filename, mimeType: danger === null ? "text/plain" : "application/octet-stream", byteLength: bytes.length, danger, parts: 1, readBytes: () => bytes };
}

export class FakeDownloads {
  #seq = 0;
  #count = 0;
  #startOrder = 0;
  readonly #ring: DownloadRecord[] = [];
  readonly #live = new Map<string, Live>();

  tools(): Record<string, Handler> {
    return {
      start_download: (args) => this.#start(args),
      save_download: (args) => this.#save(args),
      read_downloads: (args) => this.#read(args),
      read_download_body: (args) => this.#body(args),
      wait_for_download: (args) => this.#waitFor(args),
      cancel_download: (args) => this.#cancel(args),
    };
  }

  #start(args: ToolArgs): { download: DownloadRecord } {
    const url = String(args.url);
    const content = contentFor(url);
    const cap = typeof args.maxDownloadBytes === "number" ? args.maxDownloadBytes : MAX_DOWNLOAD_BYTES_DEFAULT;
    const entry = this.#begin(url, content);
    if (content.byteLength > cap) {
      this.#advance(entry, "interrupted", 0);
      throw new AntidetectError("download_too_large", `the download is ${content.byteLength} bytes, over the ${cap} byte cap; use the save policy for a large file`, 422);
    }
    this.#deliver(entry);
    return { download: { ...entry.record } };
  }

  #save(args: ToolArgs): { path: string; bytes: number } {
    const url = String(args.url);
    const folder = String(args.folder);
    const content = contentFor(url);
    const entry = this.#begin(url, content);
    if (!folder.startsWith("/") || folder.split("/").includes("..")) {
      this.#advance(entry, "interrupted", 0);
      throw new AntidetectError("path_refused", `the folder ${folder} failed the path guard`, 422);
    }
    const name = lastSegment(String(args.filename ?? content.suggestedFilename));
    entry.savedPath = args.overwrite === true ? join(folder, name) : this.#freePath(folder, name);
    const bytes = content.readBytes();
    writeFileSync(entry.savedPath, bytes);
    this.#advance(entry, "complete", bytes.length);
    return { path: entry.savedPath, bytes: bytes.length };
  }

  #read(args: ToolArgs): { downloads: DownloadRecord[]; cursor: number; truncated: boolean } {
    const since = Number(args.since ?? 0);
    const limit = Number(args.limit ?? 500);
    const entries = this.#ring.filter((record) => record.seq > since).slice(0, limit);
    return { downloads: entries.map((record) => ({ ...record })), cursor: entries.at(-1)?.seq ?? since, truncated: false };
  }

  #body(args: ToolArgs): DownloadBodyChunk {
    const entry = this.#live.get(String(args.downloadId));
    if (entry === undefined) throw new AntidetectError("no_such_download", `no download ${String(args.downloadId)}`, 422);
    this.#tick(entry);
    const held = entry.held;
    const offset = Math.max(Number(args.offset ?? 0), 0);
    const length = Math.min(Number(args.length ?? CHUNK_BYTES_MAX), CHUNK_BYTES_MAX);
    const chunk = held.subarray(offset, offset + length);
    return {
      downloadId: entry.record.downloadId,
      offset,
      size: chunk.length,
      totalSize: held.length,
      dataBase64: chunk.toString("base64"),
      eof: TERMINAL.has(entry.record.state) && offset + chunk.length >= held.length,
    };
  }

  #waitFor(args: ToolArgs): { download: DownloadRecord } {
    const since = args.since === undefined ? undefined : Number(args.since);
    const glob = args.url === undefined ? undefined : String(args.url);
    const ready = [...this.#live.values()]
      .filter((entry) => this.#matches(entry, since, glob))
      .sort((a, b) => a.startOrder - b.startOrder)[0];
    if (ready === undefined) {
      throw new TimeoutError("timeout", `no download matched within ${String(args.wait_ms)} ms`, 408);
    }
    return { download: { ...ready.record } };
  }

  #cancel(args: ToolArgs): { ok: true } {
    const entry = this.#live.get(String(args.downloadId));
    if (entry === undefined) throw new AntidetectError("no_such_download", `no download ${String(args.downloadId)}`, 422);
    if (!TERMINAL.has(entry.record.state)) {
      entry.held = Buffer.alloc(0);
      this.#advance(entry, "canceled", entry.record.receivedBytes);
    }
    return { ok: true };
  }

  #begin(url: string, content: Content): Live {
    this.#count += 1;
    this.#startOrder += 1;
    this.#seq += 1;
    const record: DownloadRecord = {
      downloadId: `download-${this.#count}`,
      seq: this.#seq,
      url,
      suggestedFilename: content.suggestedFilename,
      mimeType: content.mimeType,
      totalBytes: content.byteLength,
      receivedBytes: 0,
      state: "started",
      proxyRule: null,
      savedPath: null,
      danger: content.danger,
      startedAt: Date.now(),
      endedAt: null,
    };
    const entry: Live = { record, content, held: Buffer.alloc(0), savedPath: null, deliveredParts: 0, startOrder: this.#startOrder, firstSeq: this.#seq };
    this.#live.set(record.downloadId, entry);
    this.#ring.push({ ...record });
    return entry;
  }

  // An instant file lands at once; a streaming file starts receiving and grows one part per read.
  #deliver(entry: Live): void {
    if (entry.content.parts <= 1) {
      entry.held = entry.content.readBytes();
      entry.deliveredParts = 1;
      this.#advance(entry, "complete", entry.held.length);
      return;
    }
    this.#advance(entry, "receiving", 0);
  }

  #tick(entry: Live): void {
    if (TERMINAL.has(entry.record.state) || entry.deliveredParts >= entry.content.parts) return;
    entry.deliveredParts += 1;
    const bytes = entry.content.readBytes();
    const end = Math.round((bytes.length * entry.deliveredParts) / entry.content.parts);
    entry.held = bytes.subarray(0, end);
    const terminal = entry.deliveredParts >= entry.content.parts;
    this.#advance(entry, terminal ? "complete" : "receiving", entry.held.length);
  }

  #advance(entry: Live, state: DownloadState, receivedBytes: number): void {
    this.#seq += 1;
    const next: DownloadRecord = {
      ...entry.record,
      seq: this.#seq,
      state,
      receivedBytes,
      savedPath: entry.savedPath,
      endedAt: TERMINAL.has(state) ? Date.now() : entry.record.endedAt,
    };
    entry.record = next;
    this.#ring.push({ ...next });
  }

  #matches(entry: Live, since: number | undefined, glob: string | undefined): boolean {
    const started = since !== undefined ? entry.firstSeq > since : entry.startOrder > 0;
    return started && (glob === undefined || globMatches(glob, entry.record.url));
  }

  #freePath(folder: string, name: string): string {
    const base = join(folder, name);
    if (!existsSync(base)) return base;
    const dot = name.lastIndexOf(".");
    const stem = dot === -1 ? name : name.slice(0, dot);
    const ext = dot === -1 ? "" : name.slice(dot);
    for (let n = 1; ; n += 1) {
      const candidate = join(folder, `${stem} (${n})${ext}`);
      if (!existsSync(candidate)) return candidate;
    }
  }
}
