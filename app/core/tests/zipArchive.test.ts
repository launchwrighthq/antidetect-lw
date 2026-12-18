// Unpack safety (profile-extensions spec 2.6, 3.3 "Unpack safety", R5).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExtensionRefusalError } from "../src/extensionRefusal.ts";
import { ARCHIVE_LIMITS, unpackZip } from "../src/zipArchive.ts";
import { buildZip, type ZipFixtureEntry } from "./support/zipFixture.ts";

let parent: string;
let dest: string;
beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "antidetect-zip-test-"));
  dest = join(parent, ".staging", "stage-1", "package");
});
afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

async function refusalOf(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ExtensionRefusalError) return error.refusal;
    throw error;
  }
  throw new Error("expected a refusal");
}

async function expectNothingWritten(): Promise<void> {
  expect(await readdir(parent)).toEqual([]);
}

describe("unpackZip", () => {
  it("unpacks stored and deflated entries and folders", async () => {
    const result = await unpackZip(
      buildZip([
        { name: "manifest.json", data: '{"a":1}' },
        { name: "js/", data: "" },
        { name: "js/bg.js", data: "x".repeat(5000), method: "deflate" },
      ]),
      dest,
    );
    expect(result.bytes).toBe(7 + 5000);
    expect(await readFile(join(dest, "manifest.json"), "utf8")).toBe('{"a":1}');
    expect(await readFile(join(dest, "js", "bg.js"), "utf8")).toBe("x".repeat(5000));
  });

  const crafted: [string, ZipFixtureEntry][] = [
    ["a parent path", { name: "../x", data: "evil" }],
    ["a nested parent path", { name: "a/../../x", data: "evil" }],
    ["an absolute path", { name: "/tmp/x", data: "evil" }],
    ["a drive letter", { name: "C:/x", data: "evil" }],
    ["a backslash parent path", { name: "..\\x", data: "evil" }],
    ["a symlink entry", { name: "link", data: "/etc/passwd", symlink: true }],
  ];
  for (const [label, entry] of crafted) {
    it(`refuses ${label} and writes nothing`, async () => {
      const archive = buildZip([{ name: "manifest.json", data: "{}" }, entry]);
      expect((await refusalOf(unpackZip(archive, dest))).code).toBe("unsafe_archive");
      await expectNothingWritten();
    });
  }

  it("refuses a package over the package limit", async () => {
    const archive = buildZip([{ name: "manifest.json", data: "{}" }]);
    const refusal = await refusalOf(unpackZip(archive, dest, { ...ARCHIVE_LIMITS, maxPackageBytes: archive.length - 1 }));
    expect(refusal.code).toBe("too_large");
    await expectNothingWritten();
  });

  it("refuses an unpacked size over the limit from the declared sizes", async () => {
    const archive = buildZip([
      { name: "manifest.json", data: "{}" },
      { name: "big.bin", data: "y", declaredSize: 2 * 1024 * 1024 },
    ]);
    const refusal = await refusalOf(unpackZip(archive, dest, { ...ARCHIVE_LIMITS, maxUnpackedBytes: 1024 * 1024 }));
    expect(refusal).toEqual({ code: "too_large", message: "The unpacked extension is larger than 1 MB." });
    await expectNothingWritten();
  });

  it("refuses deflate data larger than its declared size", async () => {
    const archive = buildZip([{ name: "bomb.bin", data: "z".repeat(100_000), method: "deflate", declaredSize: 10 }]);
    expect((await refusalOf(unpackZip(archive, dest))).code).toBe("unsafe_archive");
  });

  it("uses the limits of the spec by default", () => {
    expect(ARCHIVE_LIMITS).toEqual({ maxPackageBytes: 256 * 1024 * 1024, maxUnpackedBytes: 512 * 1024 * 1024 });
  });
});
