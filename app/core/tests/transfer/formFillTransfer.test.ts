// Agent-windows spec 2.5: an export and a restore keep the profile's formFill
// option, and an archive from before the option restores as on (D6).

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { closeDataDirs, openDataDir, PASSPHRASE, seedProfile, shareInstallId, writeArchive } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

describe("formFill in a profile transfer", () => {
  it("restores formFill false", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source, { options: { formFill: false } });

    const archive = await writeArchive(source, profile.id);
    await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(target.options.get(profile.id).formFill).toBe(false);
  });

  it("restores an archive with no formFill as on", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source, { options: { formFill: false } });
    const dropFormFill = (manifest: ArchiveManifest): void => {
      delete (manifest.options as Partial<ArchiveManifest["options"]>).formFill;
    };

    const archive = await writeArchive(source, profile.id, { edit: dropFormFill });
    await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(target.options.get(profile.id).formFill).toBe(true);
  });
});
