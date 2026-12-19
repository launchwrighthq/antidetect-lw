// The download subsystem of one tab (engine-ipc.md Downloads). A policy arms
// the tab; with it armed the store records each download and holds or saves its
// bytes. memory holds the bytes up to maxDownloadBytes, save writes them to a
// folder, and default keeps the stock save with no record. A streaming fixture
// arrives in parts, so a reader sees a growing total before the end. The store
// mirrors networkCapture.ts for the record ring and responseWaits.ts for
// waitForDownload.

import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  DOWNLOAD_LIMITS,
  type DownloadBodyChunk,
  type DownloadPolicyKind,
  type DownloadRecord,
  type DownloadState,
  type DownloadWaitParams,
  type DownloadWaitResult,
  type ReadDownloadBodyParams,
  type ReadDownloadsParams,
  type ReadDownloadsResult,
  type SetDownloadPolicyParams,
  type SetDownloadPolicyResult,
  type StartDownloadParams,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import type { DownloadContent } from "./pageModel.ts";
import { SeqRing } from "./seqRing.ts";
import { globMatches } from "./urlGlob.ts";

const TERMINAL: ReadonlySet<DownloadState> = new Set(["complete", "interrupted", "canceled"]);

interface ResolvedPolicy {
  kind: DownloadPolicyKind;
  folder?: string;
  filename?: string;
  overwrite: boolean;
  maxDownloadBytes: number;
  acceptDanger: boolean;
}

interface Live {
  record: DownloadRecord;
  content: DownloadContent;
  policy: ResolvedPolicy;
  startOrder: number;
  firstSeq: number;
  held: Buffer;
  savedPath: string | null;
  timers: NodeJS.Timeout[];
}

interface Wait {
  params: DownloadWaitParams;
  afterOrder: number;
  matched?: string;
  resolve: (result: DownloadWaitResult) => void;
  reject: (error: EngineRpcError) => void;
  timer: NodeJS.Timeout;
}

function clamp(value: number | undefined, fallback: number, max: number): number {
  return Math.min(Math.max(value ?? fallback, 0), max);
}

function resolvePolicy(params: Partial<SetDownloadPolicyParams>): ResolvedPolicy {
  const kind = params.policy ?? (params.folder !== undefined ? "save" : "memory");
  const policy: ResolvedPolicy = {
    kind,
    overwrite: params.overwrite ?? false,
    maxDownloadBytes: clamp(params.maxDownloadBytes, DOWNLOAD_LIMITS.maxDownloadBytesDefault, DOWNLOAD_LIMITS.maxDownloadBytesMax),
    acceptDanger: params.acceptDanger ?? true,
  };
  if (params.folder !== undefined) policy.folder = params.folder;
  if (params.filename !== undefined) policy.filename = params.filename;
  return policy;
}

// A folder the file tools refuse: a relative path or one that walks up with "..".
function folderRefused(folder: string): boolean {
  return !folder.startsWith("/") || folder.split("/").includes("..");
}

function cleanName(name: string): string {
  return name.split(/[\\/]/).at(-1) || "download";
}

export class TabDownloads {
  private armed: ResolvedPolicy | null = null;
  private seq = 0;
  private count = 0;
  private startCount = 0;
  private readonly live = new Map<string, Live>();
  private readonly waits = new Set<Wait>();
  private readonly ring = new SeqRing<DownloadRecord>(DOWNLOAD_LIMITS.recordRing);

  constructor(private readonly now: () => number) {}

  setPolicy(params: SetDownloadPolicyParams): SetDownloadPolicyResult {
    const policy = resolvePolicy(params);
    if (policy.kind === "save" && policy.folder === undefined) {
      throw new EngineRpcError("invalid_argument", "a save policy needs an absolute folder");
    }
    this.armed = policy;
    return { policy: policy.kind };
  }

  // Returns the session to default and drops each held body.
  clearPolicy(): void {
    this.armed = null;
    for (const entry of this.live.values()) entry.held = Buffer.alloc(0);
  }

  // Issues a download for the content and applies the effective policy. The
  // policy fields of params count only when the session armed none. With none
  // armed and none in params, fallback decides: a page click takes the stock
  // default, an explicit startDownload holds the bytes in memory.
  start(content: DownloadContent, params: Partial<SetDownloadPolicyParams>, proxyRule: string | null, fallback: DownloadPolicyKind): { downloadId: string } {
    const policy = this.armed ?? this.resolveStart(params, fallback);
    this.count += 1;
    const downloadId = `download-${this.count}`;
    if (policy.kind === "default") return { downloadId };
    const entry = this.begin(downloadId, content, policy, proxyRule);
    this.guard(entry);
    if (policy.kind === "save") this.openFile(entry);
    this.deliver(entry);
    return { downloadId };
  }

  private resolveStart(params: Partial<SetDownloadPolicyParams>, fallback: DownloadPolicyKind): ResolvedPolicy {
    if (params.policy === undefined && params.folder === undefined) return resolvePolicy({ policy: fallback });
    return resolvePolicy(params);
  }

  read(params: ReadDownloadsParams): ReadDownloadsResult {
    const page = this.ring.read(params);
    return { downloads: page.entries.map((record) => ({ ...record })), cursor: page.cursor, truncated: page.truncated };
  }

  body(params: ReadDownloadBodyParams): DownloadBodyChunk {
    const entry = this.live.get(params.downloadId);
    if (entry === undefined) throw new EngineRpcError("no_such_download", `no download ${params.downloadId}`);
    const held = this.bytesOf(entry);
    const offset = Math.max(params.offset ?? 0, 0);
    const length = clamp(params.length, DOWNLOAD_LIMITS.bodyChunkBytesMax, DOWNLOAD_LIMITS.bodyChunkBytesMax);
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

  waitFor(params: DownloadWaitParams): Promise<DownloadWaitResult> {
    const afterOrder = this.startCount;
    const ready = [...this.live.values()]
      .filter((entry) => this.matches(params, afterOrder, entry))
      .sort((a, b) => a.startOrder - b.startOrder)[0];
    if (ready !== undefined && TERMINAL.has(ready.record.state)) {
      return Promise.resolve({ download: { ...ready.record } });
    }
    return new Promise<DownloadWaitResult>((resolve, reject) => {
      const wait: Wait = {
        params,
        afterOrder,
        resolve,
        reject,
        timer: setTimeout(() => this.timeout(wait), Math.max(params.waitMs, 0)),
      };
      if (ready !== undefined) wait.matched = ready.record.downloadId;
      wait.timer.unref();
      this.waits.add(wait);
    });
  }

  cancel(downloadId: string): void {
    const entry = this.live.get(downloadId);
    if (entry === undefined) throw new EngineRpcError("no_such_download", `no download ${downloadId}`);
    if (TERMINAL.has(entry.record.state)) return;
    this.clearTimers(entry);
    entry.held = Buffer.alloc(0);
    this.advance(entry, "canceled", entry.record.receivedBytes);
  }

  // A new session drops every record, held body and timer.
  reset(): void {
    for (const entry of this.live.values()) this.clearTimers(entry);
    for (const wait of this.waits) {
      clearTimeout(wait.timer);
      wait.reject(new EngineRpcError("timeout", "the session ended before a download matched"));
    }
    this.waits.clear();
    this.live.clear();
    this.ring.clear();
    this.armed = null;
    this.seq = 0;
    this.startCount = 0;
  }

  private begin(downloadId: string, content: DownloadContent, policy: ResolvedPolicy, proxyRule: string | null): Live {
    this.startCount += 1;
    this.seq += 1;
    const record: DownloadRecord = {
      downloadId,
      seq: this.seq,
      url: content.url,
      suggestedFilename: content.suggestedFilename,
      mimeType: content.mimeType,
      totalBytes: content.totalBytes,
      receivedBytes: 0,
      state: "started",
      proxyRule,
      savedPath: null,
      danger: content.danger,
      startedAt: this.now(),
      endedAt: null,
    };
    const entry: Live = { record, content, policy, startOrder: this.startCount, firstSeq: this.seq, held: Buffer.alloc(0), savedPath: null, timers: [] };
    this.live.set(downloadId, entry);
    this.ring.push(record);
    this.notifyStart(entry);
    return entry;
  }

  // A flagged download with acceptDanger false, and a memory download over the
  // cap, interrupt before any byte is held or written.
  private guard(entry: Live): void {
    const { content, policy } = entry;
    if (content.danger !== null && !policy.acceptDanger) {
      this.advance(entry, "interrupted", 0);
      throw new EngineRpcError("download_dangerous", `the browser flagged ${content.suggestedFilename}`);
    }
    if (policy.kind === "memory" && content.byteLength > policy.maxDownloadBytes) {
      this.advance(entry, "interrupted", 0);
      throw new EngineRpcError("download_too_large", `the download is ${content.byteLength} bytes, over the ${policy.maxDownloadBytes} byte cap; use the save policy for a large file`);
    }
  }

  // The save path, with a numeric suffix on a clash when overwrite is false.
  private openFile(entry: Live): void {
    const { policy, content } = entry;
    const folder = policy.folder ?? "";
    if (folderRefused(folder)) {
      this.advance(entry, "interrupted", 0);
      throw new EngineRpcError("path_refused", `the folder ${folder} failed the path guard`);
    }
    const name = cleanName(policy.filename ?? content.suggestedFilename);
    entry.savedPath = policy.overwrite ? join(folder, name) : this.freePath(folder, name);
    try {
      writeFileSync(entry.savedPath, Buffer.alloc(0));
    } catch (error) {
      this.advance(entry, "interrupted", 0);
      throw new EngineRpcError("save_failed", `cannot write ${entry.savedPath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private freePath(folder: string, name: string): string {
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

  // Instant content lands at once. A streaming fixture arrives in parts, each on
  // its own timer, so a reader between two parts sees a growing total.
  private deliver(entry: Live): void {
    const { content } = entry;
    const bytes = content.readBytes();
    const steps = content.arrivalMs > 0 ? Math.max(content.chunks, 1) : 1;
    if (steps === 1) {
      this.append(entry, bytes, "complete");
      return;
    }
    this.advance(entry, "receiving", 0);
    for (let index = 1; index <= steps; index += 1) {
      const end = Math.round((bytes.length * index) / steps);
      const terminal = index === steps;
      const timer = setTimeout(() => {
        entry.timers = entry.timers.filter((candidate) => candidate !== timer);
        this.append(entry, bytes.subarray(0, end), terminal ? "complete" : "receiving");
      }, Math.round((content.arrivalMs * index) / steps));
      timer.unref();
      entry.timers.push(timer);
    }
  }

  // Grows the held body or the saved file to the given bytes and records the state.
  private append(entry: Live, bytes: Buffer, state: DownloadState): void {
    if (entry.policy.kind === "memory") entry.held = Buffer.from(bytes);
    else if (entry.savedPath !== null) writeFileSync(entry.savedPath, bytes);
    this.advance(entry, state, bytes.length);
  }

  private advance(entry: Live, state: DownloadState, receivedBytes: number): void {
    const next: DownloadRecord = {
      ...entry.record,
      seq: (this.seq += 1),
      state,
      receivedBytes,
      savedPath: entry.savedPath,
      endedAt: TERMINAL.has(state) ? this.now() : entry.record.endedAt,
    };
    this.ring.replace(entry.record, next);
    entry.record = next;
    if (TERMINAL.has(state)) this.notifyComplete(entry);
  }

  private bytesOf(entry: Live): Buffer {
    if (entry.policy.kind !== "save" || entry.savedPath === null) return entry.held;
    try {
      return readFileSync(entry.savedPath);
    } catch {
      return Buffer.alloc(0);
    }
  }

  private notifyStart(entry: Live): void {
    for (const wait of this.waits) {
      if (wait.matched === undefined && this.matches(wait.params, wait.afterOrder, entry)) wait.matched = entry.record.downloadId;
    }
  }

  private notifyComplete(entry: Live): void {
    for (const wait of this.waits) {
      if (wait.matched !== entry.record.downloadId) continue;
      clearTimeout(wait.timer);
      this.waits.delete(wait);
      wait.resolve({ download: { ...entry.record } });
    }
  }

  private timeout(wait: Wait): void {
    this.waits.delete(wait);
    const entry = wait.matched === undefined ? undefined : this.live.get(wait.matched);
    if (entry === undefined) {
      wait.reject(new EngineRpcError("timeout", `no download matched within ${wait.params.waitMs} ms`));
      return;
    }
    wait.resolve({ download: { ...entry.record } });
  }

  private matches(params: DownloadWaitParams, afterOrder: number, entry: Live): boolean {
    const started = params.since !== undefined ? entry.firstSeq > params.since : entry.startOrder > afterOrder;
    return started && (params.url === undefined || globMatches(params.url, entry.record.url));
  }

  private clearTimers(entry: Live): void {
    for (const timer of entry.timers) clearTimeout(timer);
    entry.timers = [];
  }
}
