// Reads one file part out of a multipart/form-data body (RFC 7578), such as the
// .crx upload of profile-extensions spec 2.6. The body arrives whole, under the
// 256 MB package limit of spec 2.6, so no streaming parser is needed.

import { unprocessable } from "./errors.ts";

export const MULTIPART_BODY_LIMIT = 256 * 1024 * 1024;

export interface MultipartFile {
  fileName: string | null;
  bytes: Buffer;
}

function boundaryOf(contentType: string): string {
  const match = /;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary) throw unprocessable("the multipart body has no boundary in its content type");
  return boundary;
}

function headerParam(headers: string, name: string): string | null {
  const match = new RegExp(`;\\s*${name}="([^"]*)"`, "i").exec(headers);
  return match?.[1] ?? null;
}

export function readMultipartFile(body: Buffer, contentType: string, field: string): MultipartFile {
  const delimiter = Buffer.from(`--${boundaryOf(contentType)}`);
  let start = body.indexOf(delimiter);
  while (start !== -1) {
    const partStart = start + delimiter.length;
    if (body.subarray(partStart, partStart + 2).toString() === "--") break;
    const headersEnd = body.indexOf("\r\n\r\n", partStart);
    const next = body.indexOf(delimiter, partStart);
    if (headersEnd === -1 || next === -1) break;
    const headers = body.subarray(partStart, headersEnd).toString("utf8");
    if (headerParam(headers, "name") === field) {
      // The part data ends with the CRLF before the next delimiter.
      return { fileName: headerParam(headers, "filename"), bytes: body.subarray(headersEnd + 4, next - 2) };
    }
    start = next;
  }
  throw unprocessable(`the multipart body has no "${field}" part; send the .crx file in a part named "${field}"`);
}
