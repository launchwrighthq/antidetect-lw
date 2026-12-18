// Extension-automation spec 2.11 (D18): an archive carries automation.extensions,
// and a restore and an import write false whatever the archive holds. An
// archive from before the option reads false.

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { defaultProfileOptions } from "@antidetect/contracts";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { closeDataDirs, openDataDir, PASSPHRASE, seedProfile, shareInstallId, writeArchive } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

const SWITCH_ON = { automation: { ...defaultProfileOptions().automation, extensions: true } };

describe("automation.extensions in a profile transfer (D18)", () => {
  it("archives true, and a restore on the same install writes false", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source, { options: SWITCH_ON });
    let archived: boolean | undefined;

    const archive = await writeArchive(source, profile.id, {
      edit: (manifest: ArchiveManifest) => {
        archived = manifest.options.automation.extensions;
      },
    });
    await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(archived).toBe(true);
    expect(target.options.get(profile.id).automation.extensions).toBe(false);
  });

  it("writes false on an import from another install", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    const profile = await seedProfile(source, { options: SWITCH_ON });

    const archive = await writeArchive(source, profile.id);
    const report = await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(target.options.get(report.restoredId).automation.extensions).toBe(false);
  });

  it("restores an archive with no extensions field as false", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source, { options: SWITCH_ON });
    const dropSwitch = (manifest: ArchiveManifest): void => {
      delete (manifest.options.automation as Partial<ArchiveManifest["options"]["automation"]>).extensions;
    };

    const archive = await writeArchive(source, profile.id, { edit: dropSwitch });
    await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(target.options.get(profile.id).automation.extensions).toBe(false);
  });
});
