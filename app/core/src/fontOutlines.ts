// Whether a font store file holds glyph data the engine can draw. It reads only
// the sfnt table directory of each face. macOS 26 ships PingFangUI.ttc with
// hvgl outlines only, which FreeType, Skrifa and HarfBuzz of Chromium 141 do not
// read (engine/fonts/README.md, PingFang): a page finds a family absent when
// such a file is its only store file.

import { open, type FileHandle } from "node:fs/promises";

// Outline and bitmap tables that the font stack of the engine draws.
const DRAWABLE_TABLES = new Set(["glyf", "CFF ", "CFF2", "sbix", "CBDT", "EBDT", "bdat", "SVG "]);

export type FontFileState = "drawable" | "no-drawable-outlines" | "missing";

async function readAt(handle: FileHandle, offset: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, offset);
  return buffer.subarray(0, bytesRead);
}

async function faceOffsets(handle: FileHandle): Promise<number[]> {
  const head = await readAt(handle, 0, 12);
  if (head.length < 12) return [];
  if (head.toString("latin1", 0, 4) !== "ttcf") return [0];
  const count = head.readUInt32BE(8);
  const table = await readAt(handle, 12, 4 * count);
  return Array.from({ length: Math.floor(table.length / 4) }, (_, index) => table.readUInt32BE(4 * index));
}

async function faceTags(handle: FileHandle, offset: number): Promise<string[]> {
  const header = await readAt(handle, offset, 12);
  if (header.length < 12) return [];
  const tables = header.readUInt16BE(4);
  const directory = await readAt(handle, offset + 12, 16 * tables);
  return Array.from({ length: Math.floor(directory.length / 16) }, (_, index) =>
    directory.toString("latin1", 16 * index, 16 * index + 4),
  );
}

export async function fontFileState(path: string): Promise<FontFileState> {
  let handle: FileHandle;
  try {
    handle = await open(path, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
  try {
    for (const offset of await faceOffsets(handle)) {
      if ((await faceTags(handle, offset)).some((tag) => DRAWABLE_TABLES.has(tag))) return "drawable";
    }
    return "no-drawable-outlines";
  } finally {
    await handle.close();
  }
}
