// Captcha solvers spec 2.9: an export and a restore carry the profile's
// solver_mode option, and never a solver key or a solver_events row. Puzzle mode
// spec 3.1 step 4 applies only where a transfer carries events, so a puzzle row
// stays behind too.

import { createReadStream } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { solverKeyName } from "@antidetect/contracts";
import type { ArchiveManifest } from "../../src/transfer/archiveManifest.ts";
import { closeDataDirs, openDataDir, PASSPHRASE, seedProfile, shareInstallId, writeArchive } from "./restoreFixtures.ts";

afterEach(closeDataDirs);

const FAKE_KEY = "fake-capsolver-key-0123456789";

describe("solver state in a profile transfer", () => {
  it("restores solverMode and leaves the solver keys and events behind", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source, { options: { solverMode: "off" } });
    await source.keychain.set(solverKeyName("capsolver"), FAKE_KEY);
    source.db
      .prepare(
        "INSERT INTO solver_events (profile_id, tab_id, at, host, kind, solver_id, attempt, outcome, error_code, duration_ms, cost_cents, solver_mode) " +
          "VALUES (?, 't1', '2026-12-02T10:00:00Z', 'example.com', 'recaptcha-v2', 'capsolver', 1, 'solved', NULL, 900, 0.12, 'puzzle')",
      )
      .run(profile.id);

    const archive = await writeArchive(source, profile.id, { includeSecrets: true });
    await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(target.options.get(profile.id).solverMode).toBe("off");
    expect([...target.keychain.values.keys()].filter((key) => key.startsWith("solver-key/"))).toEqual([]);
    expect(target.db.prepare("SELECT COUNT(*) AS n FROM solver_events").get()).toEqual({ n: 0 });
  });

  it("restores an archive from before captcha solving as inherit", async () => {
    const source = await openDataDir();
    const target = await openDataDir();
    shareInstallId(source, target);
    const profile = await seedProfile(source, { options: { solverMode: "on" } });
    const dropMode = (manifest: ArchiveManifest): void => {
      delete (manifest.options as Partial<ArchiveManifest["options"]>).solverMode;
    };

    const archive = await writeArchive(source, profile.id, { edit: dropMode });
    await target.restoreService().restore(createReadStream(archive), { passphrase: PASSPHRASE }, undefined, "file");

    expect(target.options.get(profile.id).solverMode).toBe("inherit");
  });
});
