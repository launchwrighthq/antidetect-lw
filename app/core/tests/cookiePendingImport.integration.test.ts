// An import into a stopped profile on the fake engine (cookie spec 2.5): it
// is queued, and the next launch applies it before the first request (R6). It
// applies once, a failed launch keeps it pending, and cancel and profile
// delete remove it (R7). The handoff file is gone after every launch (R8), and
// replace reaches the engine on this path too (R9).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CookieImportReport, CookieState } from "@antidetect/contracts";
import { cookieImportKey } from "../src/cookieImportStore.ts";
import {
  handoffFiles,
  importFile,
  importRows,
  navigationCookieHeader,
  rawRequest,
  startCookieCore,
  type CookieCore,
} from "./support/cookieCore.ts";
import { jsonFile, TEST_VALUE } from "./support/cookieFiles.ts";

const TIMEOUT = 60_000;

describe("cookie import into a stopped profile", () => {
  let dir: string;
  let core: CookieCore;

  async function stoppedProfile(name = "Stopped"): Promise<string> {
    return (await core.profiles.create({ name, deviceProfileId: "dev-desktop" })).id;
  }

  async function queue(profileId: string, query = ""): Promise<CookieImportReport> {
    const answer = await importFile(core, profileId, jsonFile([{ name: "session", domain: "shop.example", httpOnly: true, days: 30 }]), query);
    expect(answer.status, answer.body).toBe(200);
    return JSON.parse(answer.body) as CookieImportReport;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-pending-"));
    core = await startCookieCore(dir);
  });

  afterEach(async () => {
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("queues the import, and the next launch applies it before the first request (R6)", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    const report = await queue(id);
    expect(report.state).toBe("pending");
    expect(report.entries.map((entry) => entry.status)).toEqual(["ready"]);
    expect(core.store.pending(id)).toMatchObject({ ready: 1, skipped: 0, mode: "merge", format: "json" });

    await core.sessions.launch(id);
    const launch = core.launches.at(-1)!;
    expect(launch.handoff?.cookies.map((cookie) => cookie.name)).toEqual(["session"]);
    expect(launch.handoffMode).toBe(0o600);
    expect(launch.process?.cookieImport).toEqual([{ name: "session", domain: "shop.example", path: "/", ok: true }]);
    expect(importRows(core, id).map((row) => row.state)).toEqual(["applied"]);
    expect(await core.keychain.get(cookieImportKey(id))).toBeNull();
    expect(await handoffFiles(core)).toEqual([]);

    const header = await navigationCookieHeader(core, id, "http://shop.example/");
    expect(header).toContain(`session=${TEST_VALUE}-session`);
    const lastImport = core.store.lastApplied(id);
    expect(lastImport?.state).toBe("applied");
    expect(lastImport?.entries.map((entry) => entry.status)).toEqual(["written"]);
  });

  it("applies a pending import once across two launches (R7)", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    await queue(id);
    await core.sessions.launch(id);
    await core.sessions.stop(id);
    await core.sessions.launch(id);
    expect(core.launches.map((launch) => launch.options.cookieImportPath !== undefined)).toEqual([true, false]);
    expect(core.launches[1]?.process?.cookieImport).toBeUndefined();
    expect(importRows(core, id).map((row) => row.state)).toEqual(["applied"]);
  });

  it("keeps the import pending after a failed launch, with the handoff file gone (R7, R8)", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    await queue(id);
    core.control.failNext = true;
    await expect(core.sessions.launch(id)).rejects.toThrow(/failed to start/);
    expect(core.launches[0]?.handoff?.cookies).toHaveLength(1);
    expect(importRows(core, id).map((row) => row.state)).toEqual(["pending"]);
    expect(await core.keychain.get(cookieImportKey(id))).not.toBeNull();
    expect(await handoffFiles(core)).toEqual([]);

    await core.sessions.launch(id);
    expect(importRows(core, id).map((row) => row.state)).toEqual(["applied"]);
    expect(await handoffFiles(core)).toEqual([]);
  });

  it("cancels a pending import: the row is cancelled and the keychain entry gone (R7)", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    await queue(id);
    const answer = await rawRequest(core.port, "DELETE", `/api/profiles/${id}/cookies/import/pending`);
    expect(answer.status).toBe(204);
    expect(importRows(core, id).map((row) => row.state)).toEqual(["cancelled"]);
    expect(await core.keychain.get(cookieImportKey(id))).toBeNull();
    await core.sessions.launch(id);
    expect(core.launches[0]?.options.cookieImportPath).toBeUndefined();
  });

  it("deletes the rows and the keychain entry with the profile (R7)", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    await queue(id);
    // The trash keeps the pending import (organisation spec 2.7); the purge removes it.
    expect((await rawRequest(core.port, "DELETE", `/api/profiles/${id}`)).status).toBe(204);
    expect(importRows(core, id).map((row) => row.state)).toEqual(["pending"]);
    const answer = await rawRequest(core.port, "DELETE", `/api/profiles/${id}?permanent=true`);
    expect(answer.status).toBe(204);
    expect(importRows(core, id)).toEqual([]);
    expect(await core.keychain.get(cookieImportKey(id))).toBeNull();
  });

  it("a second import replaces the pending one", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    await queue(id);
    const answer = await importFile(core, id, jsonFile([
      { name: "a", domain: "shop.example", days: 30 },
      { name: "b", domain: "shop.example", days: 30 },
    ]));
    expect(answer.status).toBe(200);
    expect(core.store.pending(id)).toMatchObject({ ready: 2 });
    expect(importRows(core, id).map((row) => row.state)).toEqual(["cancelled", "pending"]);
    await core.sessions.launch(id);
    expect(core.launches[0]?.handoff?.cookies.map((cookie) => cookie.name)).toEqual(["a", "b"]);
  });

  it("passes replace to the engine on the pending path (R9)", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    await queue(id, "?mode=replace");
    await core.sessions.launch(id);
    expect(core.launches[0]?.handoff?.mode).toBe("replace");
    const jar = await core.sessions.get(id)!.automation.getCookies();
    expect(jar.map((cookie) => cookie.name)).toEqual(["session"]);
  });

  it("answers the editor state of a stopped and a running profile", { timeout: TIMEOUT }, async () => {
    const id = await stoppedProfile();
    await queue(id);
    const stopped = JSON.parse((await rawRequest(core.port, "GET", `/api/profiles/${id}/cookies`)).body) as CookieState;
    expect(stopped).toMatchObject({ running: false, pending: { ready: 1 }, lastImport: null });
    expect(stopped.count).toBeUndefined();
    await core.sessions.launch(id);
    const running = JSON.parse((await rawRequest(core.port, "GET", `/api/profiles/${id}/cookies`)).body) as CookieState;
    expect(running).toMatchObject({ running: true, count: 1, domains: [{ domain: "shop.example", count: 1 }], pending: null });
    expect(running.lastImport?.state).toBe("applied");
  });
});
