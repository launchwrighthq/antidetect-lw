import { mkdtempSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DOWNLOAD_LIMITS, type DownloadRecord } from "@antidetect/contracts";
import { downloadContentFor } from "../src/fixtureRequests.ts";
import type { FakeEngine } from "../src/fakeEngine.ts";
import { clickRef, launchedOn, sleep } from "./support/engine.ts";

// The download subsystem of engine-ipc.md Downloads on the fake engine.
const HOST = "https://example.com";
const ORDER = `${HOST}/download/order.txt`;
const STREAM = `${HOST}/download/stream.txt`;
const HUGE = `${HOST}/download/huge.bin`;
const EXE = `${HOST}/download/installer.exe`;

function tempFolder(): string {
  return mkdtempSync(join(tmpdir(), "fake-downloads-"));
}

function fullBody(engine: FakeEngine, downloadId: string): Buffer {
  const parts: Buffer[] = [];
  let offset = 0;
  for (;;) {
    const chunk = engine.readDownloadBody({ downloadId, offset });
    parts.push(Buffer.from(chunk.dataBase64, "base64"));
    offset = chunk.offset + chunk.size;
    if (chunk.eof) return Buffer.concat(parts);
    if (chunk.size === 0) return Buffer.concat(parts);
  }
}

function only(records: DownloadRecord[], downloadId: string): DownloadRecord {
  const found = records.filter((record) => record.downloadId === downloadId).at(-1);
  if (!found) throw new Error(`no record for ${downloadId}`);
  return found;
}

describe("memory policy", () => {
  it("reads a memory download byte for byte with nothing on disk", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory" });
    const { downloadId } = engine.startDownload({ url: ORDER });
    const record = only(engine.readDownloads({}).downloads, downloadId);
    expect(record).toMatchObject({ url: ORDER, suggestedFilename: "order.txt", mimeType: "text/plain", state: "complete", savedPath: null, danger: null });
    expect(record.receivedBytes).toBe(record.totalBytes);
    expect(fullBody(engine, downloadId)).toEqual(downloadContentFor(ORDER).readBytes());
  });

  it("starts a download for a URL with no page link", () => {
    const engine = launchedOn("");
    const { downloadId } = engine.startDownload({ url: `${HOST}/files/report.txt` });
    expect(fullBody(engine, downloadId)).toEqual(downloadContentFor(`${HOST}/files/report.txt`).readBytes());
  });

  it("interrupts a memory download over the cap with download_too_large", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory", maxDownloadBytes: 10 });
    expect(() => engine.startDownload({ url: ORDER })).toThrowError(expect.objectContaining({ code: "download_too_large" }));
    expect(engine.readDownloads({}).downloads.at(-1)).toMatchObject({ state: "interrupted" });
  });

  it("interrupts the oversize fixture, which never allocates its bytes", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory" });
    expect(() => engine.startDownload({ url: HUGE })).toThrowError(expect.objectContaining({ code: "download_too_large" }));
    expect(downloadContentFor(HUGE).byteLength).toBe(DOWNLOAD_LIMITS.maxDownloadBytesDefault + 1);
  });

  it("reads a URL that holds the bytes in memory with no policy armed", () => {
    const engine = launchedOn("");
    const { downloadId } = engine.startDownload({ url: ORDER });
    expect(only(engine.readDownloads({}).downloads, downloadId).state).toBe("complete");
  });
});

describe("save policy", () => {
  it("writes the file, suffixes a clash and overwrites on request", () => {
    const folder = tempFolder();
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "save", folder });
    const first = engine.startDownload({ url: ORDER });
    const firstRecord = only(engine.readDownloads({}).downloads, first.downloadId);
    expect(firstRecord.savedPath).toBe(join(folder, "order.txt"));
    expect(readFileSync(join(folder, "order.txt"))).toEqual(downloadContentFor(ORDER).readBytes());
    const second = engine.startDownload({ url: ORDER });
    expect(only(engine.readDownloads({}).downloads, second.downloadId).savedPath).toBe(join(folder, "order (1).txt"));
    engine.setDownloadPolicy({ policy: "save", folder, overwrite: true });
    const third = engine.startDownload({ url: ORDER });
    expect(only(engine.readDownloads({}).downloads, third.downloadId).savedPath).toBe(join(folder, "order.txt"));
    expect(readdirSync(folder).sort()).toEqual(["order (1).txt", "order.txt"]);
  });

  it("refuses a relative folder with path_refused and writes nothing", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "save", folder: "relative/out" });
    expect(() => engine.startDownload({ url: ORDER })).toThrowError(expect.objectContaining({ code: "path_refused" }));
  });

  it("reads a saved download from the file", () => {
    const folder = tempFolder();
    const engine = launchedOn("");
    const { downloadId } = engine.startDownload({ url: ORDER, policy: "save", folder });
    expect(fullBody(engine, downloadId)).toEqual(downloadContentFor(ORDER).readBytes());
    expect(existsSync(join(folder, "order.txt"))).toBe(true);
  });
});

describe("danger", () => {
  it("accepts a flagged download and records the reason by default", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory" });
    const { downloadId } = engine.startDownload({ url: EXE });
    expect(only(engine.readDownloads({}).downloads, downloadId).danger).toBe("DANGEROUS_FILE");
  });

  it("interrupts a flagged download with download_dangerous when acceptDanger is false", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory", acceptDanger: false });
    expect(() => engine.startDownload({ url: EXE })).toThrowError(expect.objectContaining({ code: "download_dangerous" }));
  });
});

describe("streaming, wait and cancel", () => {
  it("reads a streaming download with a growing total and eof at the end", async () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory" });
    const { downloadId } = engine.startDownload({ url: STREAM });
    const early = engine.readDownloadBody({ downloadId });
    expect(early.eof).toBe(false);
    await sleep(120);
    const done = engine.readDownloadBody({ downloadId });
    expect(done.eof).toBe(true);
    expect(done.totalSize).toBe(downloadContentFor(STREAM).byteLength);
    expect(only(engine.readDownloads({}).downloads, downloadId).state).toBe("complete");
  });

  it("returns the match from wait_for_download", async () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory" });
    const waiting = engine.waitForDownload({ url: "*/download/*", waitMs: 1000 });
    const { downloadId } = engine.startDownload({ url: STREAM });
    const outcome = await waiting;
    expect(outcome.download.downloadId).toBe(downloadId);
    expect(outcome.download.state).toBe("complete");
  });

  it("fails wait_for_download with timeout when no download matches", async () => {
    const engine = launchedOn("");
    await expect(engine.waitForDownload({ url: "*/never", waitMs: 20 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("cancels a download in progress", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory" });
    const { downloadId } = engine.startDownload({ url: STREAM });
    engine.cancelDownload({ downloadId });
    expect(only(engine.readDownloads({}).downloads, downloadId).state).toBe("canceled");
    expect(() => engine.cancelDownload({ downloadId: "download-404" })).toThrowError(expect.objectContaining({ code: "no_such_download" }));
  });
});

describe("policy scope and page links", () => {
  it("clearDownloadPolicy returns the session to the stock default with no record", () => {
    const engine = launchedOn("");
    engine.setDownloadPolicy({ policy: "memory" });
    engine.clearDownloadPolicy();
    const { downloadId } = engine.startDownload({ url: ORDER, policy: "default" });
    expect(engine.readDownloads({}).downloads).toEqual([]);
    expect(() => engine.readDownloadBody({ downloadId })).toThrowError(expect.objectContaining({ code: "no_such_download" }));
  });

  it("starts a download from a click on the page link", () => {
    const engine = launchedOn(`${HOST}/download`);
    engine.setDownloadPolicy({ policy: "memory" });
    clickRef(engine, "e5");
    const records = engine.readDownloads({}).downloads;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ url: ORDER, state: "complete" });
  });
});
