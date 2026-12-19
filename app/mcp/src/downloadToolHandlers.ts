// The download tools. Each maps to one or more engine methods of the download
// subsystem. A download keeps the tab's session cookies and proxy route, so a
// file behind a login arrives as the signed-in browser gets it.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { DownloadRecord, SetDownloadPolicyParams, TabTarget } from "@antidetect/contracts";
import type { EngineController, ToolHandler } from "./engineController.ts";
import { checkDownloadFolder } from "./pathCheck.ts";
import { WAIT_TIMEOUT_MS_DEFAULT } from "./polling.ts";
import { compact, optionalBoolean, optionalInteger, optionalString, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult } from "./toolResults.ts";

function utf8(dataBase64: string): string {
  return Buffer.from(dataBase64, "base64").toString("utf8");
}

// The decoded text of a complete memory download that fits one body chunk. A
// saved download, an unfinished one, or one too large for a single chunk gives
// undefined, so a large file goes to a folder rather than into the reply.
async function memoryText(controller: EngineController, record: DownloadRecord): Promise<string | undefined> {
  if (record.savedPath !== null || record.state !== "complete") return undefined;
  const chunk = await controller.call("readDownloadBody", { downloadId: record.downloadId });
  return chunk.eof ? utf8(chunk.dataBase64) : undefined;
}

type RecordWithText = DownloadRecord & { text?: string };

async function withText(controller: EngineController, record: DownloadRecord): Promise<RecordWithText> {
  const text = await memoryText(controller, record);
  return text === undefined ? record : { ...record, text };
}

// The record of downloadId with the highest seq. The ring returns a record again
// after each state change, so the reader keeps the latest.
async function latestRecord(controller: EngineController, downloadId: string): Promise<DownloadRecord | undefined> {
  const { downloads } = await controller.call("readDownloads", {});
  let latest: DownloadRecord | undefined;
  for (const record of downloads) {
    if (record.downloadId === downloadId && (latest === undefined || record.seq > latest.seq)) latest = record;
  }
  return latest;
}

async function readDownloads(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const result = await controller.call("readDownloads", compact({ since: optionalInteger(args, "since"), limit: optionalInteger(args, "limit", 1) }));
  const downloads = await Promise.all(result.downloads.map((record) => withText(controller, record)));
  return jsonResult({ ...result, downloads });
}

async function startDownload(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const url = requireString(args, "url");
  const folder = optionalString(args, "folder");
  const policy: SetDownloadPolicyParams & TabTarget =
    folder === undefined ? { policy: "memory" } : { policy: "save", folder: await checkDownloadFolder(folder) };
  await controller.call("setDownloadPolicy", policy);
  const { downloadId } = await controller.call("startDownload", { url });
  const record = await latestRecord(controller, downloadId);
  if (record === undefined) return jsonResult({ downloadId });
  return jsonResult({ download: await withText(controller, record) });
}

async function saveDownload(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const url = requireString(args, "url");
  const folder = await checkDownloadFolder(requireString(args, "folder"));
  const policy = compact<SetDownloadPolicyParams & TabTarget>({
    policy: "save",
    folder,
    filename: optionalString(args, "filename"),
    overwrite: optionalBoolean(args, "overwrite"),
  });
  await controller.call("setDownloadPolicy", policy);
  // The cursor before the start lets the wait match the download this call issues.
  const { cursor } = await controller.call("readDownloads", {});
  await controller.call("startDownload", { url });
  const { download } = await controller.call("waitForDownload", { since: cursor, waitMs: WAIT_TIMEOUT_MS_DEFAULT });
  return jsonResult({ path: download.savedPath, bytes: download.receivedBytes });
}

async function waitForDownload(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const params = compact({
    since: optionalInteger(args, "since"),
    url: optionalString(args, "url"),
    waitMs: optionalInteger(args, "wait_ms") ?? WAIT_TIMEOUT_MS_DEFAULT,
  });
  const { download } = await controller.call("waitForDownload", params);
  return jsonResult({ download: await withText(controller, download) });
}

async function readDownloadBody(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  const chunk = await controller.call(
    "readDownloadBody",
    compact({ downloadId: requireString(args, "downloadId"), offset: optionalInteger(args, "offset"), length: optionalInteger(args, "length") }),
  );
  return jsonResult(chunk);
}

async function cancelDownload(controller: EngineController, args: ToolArgs): Promise<CallToolResult> {
  await controller.call("cancelDownload", { downloadId: requireString(args, "downloadId") });
  return jsonResult({ ok: true });
}

export const downloadToolHandlers: Readonly<Record<string, ToolHandler>> = {
  read_downloads: readDownloads,
  start_download: startDownload,
  save_download: saveDownload,
  wait_for_download: waitForDownload,
  read_download_body: readDownloadBody,
  cancel_download: cancelDownload,
};
