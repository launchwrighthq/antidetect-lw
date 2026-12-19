// Building blocks for the requests that page fixtures declare.

import { DOWNLOAD_LIMITS, type CaptureSource, type Cookie, type HeaderList } from "@antidetect/contracts";
import type { DownloadContent } from "./pageModel.ts";
import type { RequestSpec, ResponseSpec } from "./traffic.ts";

export function resolveUrl(base: string, path: string): string {
  return new URL(path, base).toString();
}

export function jsonResponse(status: number, value: unknown, setCookies?: Cookie[]): ResponseSpec {
  const response: ResponseSpec = { status, mimeType: "application/json", body: Buffer.from(JSON.stringify(value)) };
  if (setCookies !== undefined) response.setCookies = setCookies;
  return response;
}

export function textResponse(mimeType: string, body: Buffer | string): ResponseSpec {
  return { status: 200, mimeType, body: typeof body === "string" ? Buffer.from(body) : body };
}

export function getRequest(url: string, resourceType: string, source: CaptureSource, response: RequestSpec["response"]): RequestSpec {
  return { method: "GET", url, resourceType, source, response };
}

// The /download page and the files it serves as a text/plain attachment.
export const DOWNLOAD_PAGE_PATH = "/download";
export const DOWNLOAD_ORDER_PATH = "/download/order.txt";
export const DOWNLOAD_REPORT_PATH = "/download/report.csv";
// Over the default memory cap, for the download_too_large interrupt.
export const DOWNLOAD_OVERSIZE_PATH = "/download/huge.bin";
// A .exe, which the browser flags as dangerous.
export const DOWNLOAD_DANGEROUS_PATH = "/download/installer.exe";
// Arrives in parts, for a reader that watches a growing total.
export const DOWNLOAD_STREAM_PATH = "/download/stream.txt";

// A file name whose extension runs on the person's machine. The browser flags
// such a download as dangerous (download spec, danger by type).
const DANGEROUS_EXTENSIONS = new Set(["exe", "scr", "bat", "cmd", "com", "msi", "dll", "jar", "ps1"]);

// A URL under /download that names a file, which a click downloads. The
// /download page itself is not one.
export function isDownloadFileUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    return path.startsWith(`${DOWNLOAD_PAGE_PATH}/`) && path.length > DOWNLOAD_PAGE_PATH.length + 1;
  } catch {
    return false;
  }
}

// text/plain attachment: a Content-Disposition names the file, so the browser
// saves it instead of showing it.
export function attachmentResponse(content: DownloadContent): ResponseSpec {
  return {
    status: 200,
    mimeType: content.mimeType,
    headers: [{ name: "content-disposition", value: `attachment; filename="${content.suggestedFilename}"` }],
    body: content.readBytes(),
  };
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

// The file a download URL serves. A name that contains "huge" or "large" sizes
// past the memory cap without allocating. A name that contains "stream" arrives
// in parts. A dangerous extension carries a danger reason. Any other URL gives a
// small text file, so startDownload works for a URL with no page link.
export function downloadContentFor(url: string): DownloadContent {
  const filename = lastSegment(new URL(url).pathname);
  const lower = filename.toLowerCase();
  const danger = DANGEROUS_EXTENSIONS.has(extensionOf(filename)) ? "DANGEROUS_FILE" : null;
  if (lower.includes("huge") || lower.includes("large")) {
    const byteLength = DOWNLOAD_LIMITS.maxDownloadBytesDefault + 1;
    return { url, suggestedFilename: filename, mimeType: "application/octet-stream", byteLength, totalBytes: byteLength, danger, arrivalMs: 0, chunks: 1, readBytes: () => Buffer.alloc(byteLength, "x") };
  }
  if (lower.includes("stream")) {
    const bytes = textBody(filename, 160);
    return { url, suggestedFilename: filename, mimeType: "text/plain", byteLength: bytes.length, totalBytes: bytes.length, danger, arrivalMs: 40, chunks: 4, readBytes: () => bytes };
  }
  const bytes = textBody(filename, 8);
  const mimeType = danger === null ? "text/plain" : "application/octet-stream";
  return { url, suggestedFilename: filename, mimeType, byteLength: bytes.length, totalBytes: bytes.length, danger, arrivalMs: 0, chunks: 1, readBytes: () => bytes };
}

export function postJson(url: string, value: unknown, headers: HeaderList, response: ResponseSpec): RequestSpec {
  return {
    method: "POST",
    url,
    resourceType: "fetch",
    source: "document",
    headers: [{ name: "content-type", value: "application/json" }, ...headers],
    body: Buffer.from(JSON.stringify(value)),
    response,
  };
}
