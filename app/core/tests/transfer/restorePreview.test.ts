// The import preview (profile-backup-transfer spec 2.8, 2.13, D7). It lists the
// host fit shortfalls of the effective device and the restore still goes ahead.
// An archive from a newer engine major answers 422 engine_too_old and writes nothing.

import { createReadStream } from "node:fs";
import { randomBytes } from "node:crypto";
import { open, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { deviceFit } from "../../src/deviceFit.ts";
import { fontStoreKeyFor } from "../../src/osKey.ts";
import { readHostFixture, sameOnEveryBackend } from "../support/hostRecords.ts";
import { BOUND_DEVICE, closeDataDirs, openDataDir, PASSPHRASE, profileRow, PROXY_PASSWORD, seedProfile, writeArchive } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

describe("the import preview", () => {
  it("lists a GPU shortfall of a host profile without the limit, and the restore goes ahead", async () => {
    const host = sameOnEveryBackend(await readHostFixture("host-linux-hybrid"));
    delete host.webgl2!.parameters.MAX_VERTEX_UNIFORM_VECTORS;
    delete host.vulkan!.webgl2!.parameters.MAX_VERTEX_UNIFORM_VECTORS;
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    const fontKey = fontStoreKeyFor(target.deviceDb.getConfig(BOUND_DEVICE)!)!;
    const fitter = (config: Parameters<typeof deviceFit>[0]) =>
      deviceFit(config, { capabilities: host, problem: null, fontKeys: new Set([fontKey]), platform: "linux" });
    const service = target.restoreService({ fitter: async () => fitter });
    const path = await writeArchive(source, profile.id);

    const preview = await service.preview(createReadStream(path), { passphrase: PASSPHRASE });
    expect(preview.shortfalls).toContain("WebGL2 MAX_VERTEX_UNIFORM_VECTORS is not reported by the host");
    const report = await service.restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    expect(report.shortfalls).toEqual(preview.shortfalls);
    expect(profileRow(target.db, profile.id)).toBeDefined();
  });

  it("answers 422 engine_too_old for a newer engine major, naming both versions, and writes nothing", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    const path = await writeArchive(source, profile.id, { edit: (manifest) => void (manifest.engineChromiumVersion = "152.0.7600.10") });

    const preview = await target.restoreService().preview(createReadStream(path), { passphrase: PASSPHRASE });
    expect(preview.engine).toEqual({ archive: "152.0.7600.10", target: "141.0.7390.54", tooOld: true });
    const refused = target.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    await expect(refused).rejects.toMatchObject({ statusCode: 422, code: "engine_too_old" });
    await expect(refused).rejects.toThrow(/152\.0\.7600\.10.*141\.0\.7390\.54/);
    expect(profileRow(target.db, profile.id)).toBeUndefined();
    expect(await readdir(join(target.root, "user-data")).catch(() => [])).toEqual([]);
  });

  it("restores an archive from an older engine major", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    const path = await writeArchive(source, profile.id, { edit: (manifest) => void (manifest.engineChromiumVersion = "139.0.7258.5") });
    const report = await target.restoreService().restore(createReadStream(path), { passphrase: PASSPHRASE }, undefined, "file");
    expect(report.engine.tooOld).toBe(false);
  });

  it("names both Chrome versions, the source OS, the proxy and the secret names", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source, {
      proxy: { type: "HTTP", host: "proxy.example", port: 3128, username: "u", password: PROXY_PASSWORD },
    });
    await source.keychain.set("proxy-secret/unused", "x");
    const path = await writeArchive(source, profile.id, {
      edit: (manifest) => {
        manifest.devices.bound.chromeVersion = "139.0.7258.5";
        manifest.sourceOs = "win32";
      },
    });
    const preview = await target.restoreService({ targetOs: "linux" }).preview(createReadStream(path), { passphrase: PASSPHRASE });
    expect(preview).toMatchObject({
      profileId: profile.id,
      profileName: "Shop account",
      device: { id: BOUND_DEVICE, chromeVersion: "139.0.7258.5", targetChromeVersion: target.deviceDb.getRow(BOUND_DEVICE)!.chromeVersion, state: "present" },
      preset: null,
      sourceOs: "win32",
      targetOs: "linux",
      cookieCount: 2,
      savedPasswordCount: 2,
      otherInstall: true,
      proxy: { source: "static", summary: "HTTP proxy.example:3128" },
      secretNames: [],
      clash: { state: "free", existingName: null, running: false },
      shortfalls: [],
    });
    expect(preview.totalFileSize).toBeGreaterThan(0);
    expect(JSON.stringify(preview)).not.toContain(PROXY_PASSWORD);
  });

  it("previews from the head of the file only", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source);
    await writeFile(join(profile.userDataDir, "Default", "large.bin"), randomBytes(3 * 1024 * 1024));
    const path = await writeArchive(source, profile.id);
    expect((await stat(path)).size).toBeGreaterThan(3 * 1024 * 1024);
    const handle = await open(path, "r");
    const head = Buffer.alloc(1536 * 1024);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    await handle.close();
    const preview = await target.restoreService().preview(Readable.from([head.subarray(0, bytesRead)]), { passphrase: PASSPHRASE });
    expect(preview.profileId).toBe(profile.id);
  });
});
