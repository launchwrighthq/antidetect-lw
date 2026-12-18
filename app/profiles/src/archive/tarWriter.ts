// The tar blocks of archive format 2 (spec section 2.2): POSIX ustar headers,
// with a pax extended header for a long or non-ASCII path, a sub-second mtime
// or a size past the 8 GiB ustar limit. The archive writer streams the file
// bodies between these blocks.

export const BLOCK = 512;
export const TAR_END = Buffer.alloc(BLOCK * 2);
const USTAR_SIZE_MAX = 0o77777777777;

export type TarTypeflag = "0" | "5" | "x" | "1" | "2" | "3";

export interface UstarFields {
  name: string;
  size: number;
  mtimeSeconds: number;
  typeflag: TarTypeflag;
  linkname?: string;
}

function writeOctal(block: Buffer, value: number, offset: number, width: number): void {
  block.write(value.toString(8).padStart(width - 1, "0") + "\0", offset, width, "ascii");
}

export function ustarBlock(fields: UstarFields): Buffer {
  const block = Buffer.alloc(BLOCK);
  block.write(fields.name, 0, 100, "utf8");
  writeOctal(block, fields.typeflag === "5" ? 0o755 : 0o644, 100, 8);
  writeOctal(block, 0, 108, 8);
  writeOctal(block, 0, 116, 8);
  writeOctal(block, Math.min(fields.size, USTAR_SIZE_MAX), 124, 12);
  writeOctal(block, Math.max(0, Math.floor(fields.mtimeSeconds)), 136, 12);
  block.write(fields.typeflag, 156, 1, "ascii");
  if (fields.linkname !== undefined) block.write(fields.linkname, 157, 100, "utf8");
  block.write("ustar\0", 257, 6, "ascii");
  block.write("00", 263, 2, "ascii");
  block.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return block;
}

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (String(length).length + Buffer.byteLength(body) !== length) length += 1;
  return `${length}${body}`;
}

export function tarPadding(size: number): Buffer {
  const rest = size % BLOCK;
  return rest === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK - rest);
}

export function paxMtime(mtimeMs: number): string {
  const ms = Math.round(mtimeMs);
  return `${Math.floor(ms / 1000)}.${String(ms % 1000).padStart(3, "0")}`;
}

// The header blocks of one regular file entry, the pax header first when needed.
export function fileHeader(path: string, size: number, mtimeMs: number): Buffer {
  const records: string[] = [];
  const asciiShort = /^[\x20-\x7e]*$/.test(path) && path.length <= 100;
  if (!asciiShort) records.push(paxRecord("path", path));
  if (Math.round(mtimeMs) % 1000 !== 0) records.push(paxRecord("mtime", paxMtime(mtimeMs)));
  if (size > USTAR_SIZE_MAX) records.push(paxRecord("size", String(size)));
  const name = asciiShort ? path : path.replace(/[^\x20-\x7e]/g, "_").slice(-100);
  const main = ustarBlock({ name, size, mtimeSeconds: Math.round(mtimeMs) / 1000, typeflag: "0" });
  if (records.length === 0) return main;
  const pax = Buffer.from(records.join(""), "utf8");
  const paxHead = ustarBlock({ name: "PaxHeader", size: pax.length, mtimeSeconds: Math.round(mtimeMs) / 1000, typeflag: "x" });
  return Buffer.concat([paxHead, pax, tarPadding(pax.length), main]);
}
