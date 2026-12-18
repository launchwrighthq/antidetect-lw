// Builds zip archives for extension tests, crafted ones included: `../x`, absolute names,
// symlink entries and lying sizes. Version made by is Unix, so the mode sits in the external
// attributes as the zip tools of Linux write it.

import { crc32, deflateRawSync } from "node:zlib";

export interface ZipFixtureEntry {
  name: string;
  data?: Buffer | string;
  method?: "store" | "deflate";
  symlink?: boolean;
  // Overrides the uncompressed size in both headers.
  declaredSize?: number;
}

export function buildZip(entries: ZipFixtureEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(entry.data ?? "");
    const deflate = entry.method === "deflate";
    const stored = deflate ? deflateRawSync(data) : data;
    const size = entry.declaredSize ?? data.length;
    const mode = entry.symlink ? 0o120777 : entry.name.endsWith("/") ? 0o040755 : 0o100644;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, stored);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((mode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + stored.length;
  }
  const centralDirectory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDirectory, end]);
}

// A zip of an unpacked extension: manifest.json plus the named files, deflated.
export function buildExtensionZip(manifest: Record<string, unknown>, files: Record<string, string> = {}): Buffer {
  return buildZip([
    { name: "manifest.json", data: JSON.stringify(manifest), method: "deflate" },
    ...Object.entries(files).map(([name, data]) => ({ name, data, method: "deflate" as const })),
  ]);
}

export function mv3Manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { manifest_version: 3, name: "Test Extension", version: "1.0.0", ...overrides };
}
