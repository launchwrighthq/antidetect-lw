// A streaming reader of the tar of archive format 2. It reads ustar headers and
// pax extended headers, yields regular files and folders, and refuses links and
// special files as archive_damaged. ByteReader pulls exact byte counts from an
// async stream with no more than one source chunk held at a time.

import { damaged } from "./archiveErrors.ts";
import { BLOCK } from "./tarWriter.ts";

export class ByteReader {
  private head: Buffer = Buffer.alloc(0);
  private readonly source: AsyncIterator<Buffer>;

  constructor(source: AsyncIterator<Buffer>) {
    this.source = source;
  }

  // Exactly count bytes, or null at a clean end before the first byte.
  async exactly(count: number): Promise<Buffer | null> {
    const parts: Buffer[] = [];
    let have = 0;
    for await (const piece of this.pieces(count)) {
      parts.push(piece);
      have += piece.length;
    }
    if (have === 0 && count > 0) return null;
    if (have < count) throw damaged(`the archive data ends ${count - have} bytes early`);
    return parts.length === 1 ? parts[0]! : Buffer.concat(parts, have);
  }

  // Up to count bytes in source-sized pieces; the caller checks the total.
  async *pieces(count: number): AsyncGenerator<Buffer> {
    let left = count;
    while (left > 0) {
      if (this.head.length === 0) {
        const next = await this.source.next();
        if (next.done) return;
        this.head = next.value;
        continue;
      }
      const piece = this.head.subarray(0, Math.min(left, this.head.length));
      this.head = this.head.subarray(piece.length);
      left -= piece.length;
      yield piece;
    }
  }

  async *rest(): AsyncGenerator<Buffer> {
    if (this.head.length > 0) yield this.head;
    this.head = Buffer.alloc(0);
    for (;;) {
      const next = await this.source.next();
      if (next.done) return;
      yield next.value;
    }
  }
}

export interface TarEntry {
  path: string;
  type: "file" | "directory";
  size: number;
  mtimeMs: number;
}

function text(block: Buffer, offset: number, width: number): string {
  const field = block.subarray(offset, offset + width);
  const end = field.indexOf(0);
  return field.subarray(0, end < 0 ? width : end).toString("utf8");
}

function octal(block: Buffer, offset: number, width: number, what: string): number {
  const digits = text(block, offset, width).trim();
  if (!/^[0-7]*$/.test(digits)) throw damaged(`a tar header has a bad ${what} field`);
  return digits === "" ? 0 : parseInt(digits, 8);
}

function checkSum(block: Buffer): void {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) sum += index >= 148 && index < 156 ? 0x20 : block[index]!;
  if (octal(block, 148, 8, "checksum") !== sum) throw damaged("a tar header fails its checksum");
}

function parsePax(body: Buffer): Map<string, string> {
  const records = new Map<string, string>();
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    const length = space < 0 ? NaN : Number(body.subarray(at, space).toString("ascii"));
    if (!Number.isInteger(length) || length <= 0 || at + length > body.length) throw damaged("a pax header is malformed");
    const record = body.subarray(space + 1, at + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    if (equals < 0) throw damaged("a pax record has no value");
    records.set(record.slice(0, equals), record.slice(equals + 1));
    at += length;
  }
  return records;
}

function paxNumber(value: string, shape: RegExp, what: string): number {
  if (!shape.test(value)) throw damaged(`a pax ${what} record is not a number`);
  return Number(value);
}

const PAX_MAX_BYTES = 64 * 1024;

// Yields each entry; the caller reads its body with readBody before the next.
export async function* readTarEntries(reader: ByteReader): AsyncGenerator<TarEntry> {
  let pax = new Map<string, string>();
  for (;;) {
    const block = await reader.exactly(BLOCK);
    if (block === null) throw damaged("the tar ends with no end marker");
    if (block.every((byte) => byte === 0)) return;
    checkSum(block);
    const typeflag = String.fromCharCode(block[156]!);
    const size = octal(block, 124, 12, "size");
    if (typeflag === "x" || typeflag === "g") {
      if (size > PAX_MAX_BYTES) throw damaged("a pax header is too large");
      const body = (await reader.exactly(size + padTo(size))) ?? Buffer.alloc(0);
      if (typeflag === "x") pax = parsePax(body.subarray(0, size));
      continue;
    }
    if (typeflag !== "0" && typeflag !== "\0" && typeflag !== "5") {
      throw damaged(`the archive holds a link or special file (tar type ${JSON.stringify(typeflag)})`);
    }
    const prefix = text(block, 345, 155);
    const name = text(block, 0, 100);
    const paxSize = pax.get("size");
    const paxMtime = pax.get("mtime");
    yield {
      path: pax.get("path") ?? (prefix !== "" ? `${prefix}/${name}` : name),
      type: typeflag === "5" ? "directory" : "file",
      size: paxSize !== undefined ? paxNumber(paxSize, /^\d+$/, "size") : size,
      mtimeMs:
        paxMtime !== undefined
          ? Math.round(paxNumber(paxMtime, /^\d+(\.\d+)?$/, "mtime") * 1000)
          : octal(block, 136, 12, "mtime") * 1000,
    };
    pax = new Map();
  }
}

export function padTo(size: number): number {
  const rest = size % BLOCK;
  return rest === 0 ? 0 : BLOCK - rest;
}

// The body of the current entry in pieces, then its block padding consumed.
export async function* readBody(reader: ByteReader, entry: TarEntry): AsyncGenerator<Buffer> {
  let have = 0;
  for await (const piece of reader.pieces(entry.size)) {
    have += piece.length;
    yield piece;
  }
  if (have < entry.size) throw damaged(`the tar entry ${entry.path} ends early`);
  if ((await reader.exactly(padTo(entry.size))) === null && padTo(entry.size) > 0) {
    throw damaged(`the tar entry ${entry.path} ends early`);
  }
}
