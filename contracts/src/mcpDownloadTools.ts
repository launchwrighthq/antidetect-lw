// The download tools. Each maps to one or more engine methods of
// engineDownloads.ts. A download keeps the tab's session cookies and proxy
// route, so a file behind a login arrives as the signed-in browser gets it.

import { DOWNLOAD_LIMITS } from "./engineDownloads.ts";
import { sinceProperties, type McpToolDefinition } from "./mcpSchema.ts";

const GLOB_RULE =
  'A glob matches the whole final URL. "*" matches any run of characters, "/" included; every other character is literal, "?" too. Example: "*/orders/*.txt".';

export const downloadTools: readonly McpToolDefinition[] = [
  {
    name: "read_downloads",
    description: `Return the download records of the profile, in seq order, with cursor for the next call. A record comes again after each state change, so merge records by downloadId. Each record has url, suggestedFilename, mimeType, totalBytes, receivedBytes, state, proxyRule, savedPath, danger and times. For a small in-memory download the result also returns its text. A large file goes to a folder with save_download, not to this reply. The ring holds the last ${DOWNLOAD_LIMITS.recordRing} downloads.`,
    inputSchema: {
      type: "object",
      properties: { ...sinceProperties },
      additionalProperties: false,
    },
  },
  {
    name: "start_download",
    description: `Start a download for a URL on the tab, as a link or a script download would, and return its record. The download keeps the tab's session cookies and proxy route, so a file behind a login arrives signed in. With folder, the engine saves the file there. Without folder, the engine holds the bytes in memory, up to ${DOWNLOAD_LIMITS.maxDownloadBytesDefault} bytes; read them with read_downloads. A memory download over the cap fails with download_too_large: pass folder for a large file. A url that is not http or https fails with invalid_argument.`,
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The absolute http or https URL to download." },
        folder: { type: "string", description: "An absolute folder on the core's host to save the file in. Omit it to hold the bytes in memory." },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "save_download",
    description: `Save a download of a URL to a folder and return the saved path and the byte count. The file keeps the tab's session cookies and proxy route. It writes as it arrives, so a file too large to hold in memory works. overwrite false keeps an existing file and adds a numeric suffix, name (1).txt; true replaces it. A folder outside the allowed root fails with path_refused and writes nothing.`,
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The absolute http or https URL to download." },
        folder: { type: "string", description: "An absolute folder on the core's host to save the file in." },
        filename: { type: "string", description: "The file name under folder. Omit it for the server's suggested name, cleaned of path separators." },
        overwrite: { type: "boolean", description: "true replaces an existing file; false adds a numeric suffix. Default false." },
      },
      required: ["url", "folder"],
      additionalProperties: false,
    },
  },
  {
    name: "wait_for_download",
    description: `Wait for the next download that starts after this call and return its record. Arm it before the click or the navigation that starts the download. A matching download returns its record at wait_ms even while it still arrives; with no match in wait_ms the call fails with timeout. The download keeps the tab's session and proxy. ${GLOB_RULE}`,
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: `A glob the final URL must match. Omit it to match any download. ${GLOB_RULE}` },
        since: { type: "integer", minimum: 0, description: "Match a download with a seq above this value. Pass the cursor of a previous read_downloads." },
        wait_ms: { type: "integer", minimum: 0, description: "How long to wait for a matching download, in milliseconds." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_download_body",
    description: `Read the bytes of a download in chunks, the same shape as read_response_body. offset and length page through a large or a still-arriving file. The chunk carries size, totalSize, dataBase64 and eof, with eof true when offset plus size reaches totalSize and the download no longer grows. For a small complete download, read_downloads returns the text and needs no body read. An unknown downloadId fails with no_such_download.`,
    inputSchema: {
      type: "object",
      properties: {
        downloadId: { type: "string", description: "The downloadId of a record from read_downloads." },
        offset: { type: "integer", minimum: 0, description: "The first byte to read. Default 0." },
        length: { type: "integer", minimum: 1, description: `The most bytes to read, up to ${DOWNLOAD_LIMITS.bodyChunkBytesMax}. Default that cap.` },
      },
      required: ["downloadId"],
      additionalProperties: false,
    },
  },
  {
    name: "cancel_download",
    description:
      "Stop a download and drop its held bytes or its partial file. The record goes to canceled. An unknown downloadId fails with no_such_download.",
    inputSchema: {
      type: "object",
      properties: {
        downloadId: { type: "string", description: "The downloadId of a record from read_downloads." },
      },
      required: ["downloadId"],
      additionalProperties: false,
    },
  },
];
