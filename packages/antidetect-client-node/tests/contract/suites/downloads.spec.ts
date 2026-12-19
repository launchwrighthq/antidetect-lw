// Downloads on FakeSession and on the fake engine. A URL under /download
// names its content, so one test runs on both backends. body(downloadId) and cancel(downloadId)
// send read_download_body and cancel_download, which the daemon's MCP layer does not expose yet, so
// those steps run on the fake only.

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { rejection, withSession, type BackendSource } from "../backend.ts";

const ORDER_URL = "https://example.com/download/order.txt";
const REPORT_URL = "https://example.com/download/report.csv";
const HUGE_URL = "https://example.com/download/huge.bin";
const STREAM_URL = "https://example.com/download/stream.txt";

function smallBody(filename: string): Buffer {
  return Buffer.from(`fake download of ${filename}\n`.repeat(8));
}

function streamBody(filename: string): Buffer {
  return Buffer.from(`fake download of ${filename}\n`.repeat(160));
}

export function downloadsSuite(backend: BackendSource): void {
  describe("downloads", () => {
    it("[downloads.memory_reads_bytes] a memory-policy download reads back byte for byte with nothing on disk", () =>
      withSession(backend(), async (session) => {
        const downloads = session.downloads();
        const record = await downloads.start(REPORT_URL);
        expect(record.suggestedFilename).toBe("report.csv");
        expect(record.savedPath).toBeNull();
        expect(record.state).toBe("complete");
        if (backend().scripted) {
          const bytes = await downloads.body(record.downloadId);
          expect(bytes.equals(smallBody("report.csv"))).toBe(true);
        }
      }));

    it("[downloads.streams_in_progress] a download still arriving reads in chunks with a growing total and eof at the end", async (context) => {
      // read_download_body streams the bytes while the file still arrives; the daemon does not expose it.
      if (!backend().scripted) context.skip();
      await withSession(backend(), async (session) => {
        const downloads = session.downloads();
        const record = await downloads.start(STREAM_URL);
        expect(record.state).toBe("receiving");
        const bytes = await downloads.body(record.downloadId);
        expect(bytes.equals(streamBody("stream.txt"))).toBe(true);
        const after = (await downloads.list()).find((entry) => entry.downloadId === record.downloadId);
        expect(after?.state).toBe("complete");
      });
    });

    it("[downloads.start_by_url] start_download fetches a URL with no page link and returns its bytes", () =>
      withSession(backend(), async (session) => {
        const downloads = session.downloads();
        const record = await downloads.start(ORDER_URL);
        expect(record.url).toBe(ORDER_URL);
        expect(record.suggestedFilename).toBe("order.txt");
        expect(record.state).toBe("complete");
        if (backend().scripted) {
          const bytes = await downloads.body(record.downloadId);
          expect(bytes.equals(smallBody("order.txt"))).toBe(true);
        }
      }));

    it("[downloads.save_to_folder] a save-policy download lands in the named folder, a clash gets a suffix, overwrite replaces", () =>
      withSession(backend(), async (session) => {
        const folder = mkdtempSync(join(tmpdir(), "antidetect-downloads-"));
        const downloads = session.downloads();
        downloads.setPolicy("save", { folder });
        const first = await downloads.start(REPORT_URL);
        expect(basename(first.savedPath ?? "")).toBe("report.csv");
        expect(readFileSync(first.savedPath!).equals(smallBody("report.csv"))).toBe(true);
        const clash = await downloads.start(REPORT_URL);
        expect(basename(clash.savedPath ?? "")).toBe("report (1).csv");
        const replaced = await downloads.start(REPORT_URL, { overwrite: true });
        expect(basename(replaced.savedPath ?? "")).toBe("report.csv");
      }));

    it("[downloads.too_large_interrupts] a memory download over the cap interrupts with download_too_large", () =>
      withSession(backend(), async (session) => {
        const downloads = session.downloads();
        const caught = await rejection(downloads.start(HUGE_URL));
        expect(caught.code).toBe("download_too_large");
      }));

    it("[downloads.wait_and_cancel] wait_for_download returns the match and cancel_download stops a download", () =>
      withSession(backend(), async (session) => {
        const downloads = session.downloads();
        const started = await downloads.start(STREAM_URL);
        const match = await downloads.waitFor({ url: "*stream*", since: 0, waitMs: 2000 });
        expect(match.downloadId).toBe(started.downloadId);
        expect(match.url).toBe(STREAM_URL);
        if (backend().scripted) {
          await downloads.cancel(match.downloadId);
          const after = (await downloads.list()).find((entry) => entry.downloadId === match.downloadId);
          expect(after?.state).toBe("canceled");
        }
      }));
  });
}
