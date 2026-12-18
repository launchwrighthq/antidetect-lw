// The Windows engine version read: a VS_FIXEDFILEINFO block in place of --version.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readEngineVersion } from "../src/index.ts";
import { peFileVersion } from "../src/peVersion.ts";

function fixedFileInfo([a, b, c, d]: [number, number, number, number]): Buffer {
  const block = Buffer.alloc(52);
  block.writeUInt32LE(0xfeef04bd, 0);
  block.writeUInt32LE(0x00010000, 4);
  block.writeUInt32LE(((a << 16) | b) >>> 0, 8);
  block.writeUInt32LE(((c << 16) | d) >>> 0, 12);
  return block;
}

// VS_VERSIONINFO: three WORD fields, the UTF-16 key, padding to a 4-byte boundary, the block.
function versionResource(block: Buffer): Buffer {
  return Buffer.concat([Buffer.alloc(6), Buffer.from("VS_VERSION_INFO\0", "utf16le"), Buffer.alloc(2), block]);
}

// An executable stand-in. The code part holds the bare signature, as chrome.exe 141 does.
function executable(resource: Buffer): Buffer {
  const code = Buffer.concat([Buffer.alloc(512), fixedFileInfo([36998, 35144, 18432, 0]), Buffer.alloc(460)]);
  return Buffer.concat([Buffer.from("MZ"), Buffer.alloc(510), code, resource, Buffer.alloc(64)]);
}

describe("peFileVersion", () => {
  it("reads the block after the VS_VERSION_INFO key and skips a signature in code", () => {
    expect(peFileVersion(executable(versionResource(fixedFileInfo([141, 0, 7390, 54]))))).toBe("141.0.7390.54");
  });

  it("answers null when no key precedes a block", () => {
    expect(peFileVersion(executable(Buffer.alloc(52)))).toBeNull();
  });
});

describe("readEngineVersion on Windows", () => {
  it("reads the version resource and never runs the binary", async () => {
    const dir = await mkdtemp(join(tmpdir(), "antidetect-pe-version-"));
    try {
      const binary = join(dir, "chrome.exe");
      await writeFile(binary, executable(versionResource(fixedFileInfo([141, 0, 7390, 54]))), { mode: 0o644 });
      await expect(readEngineVersion(binary, "win32")).resolves.toBe("141.0.7390.54");
      await writeFile(binary, executable(Buffer.alloc(52)));
      await expect(readEngineVersion(binary, "win32")).rejects.toThrow("holds no Windows version resource");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
