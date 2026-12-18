// No stray copy of a cookie value (cookie spec 2.10, R8, R14). The pending
// payload is never in the app database, the data folder or the user-data-dir,
// and the handoff file is gone after every launch. No value reaches a core log
// line, a table or an answered or stored report.

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filesHolding, handoffFiles, importFile, rawRequest, startCookieCore, type CookieCore } from "./support/cookieCore.ts";
import { jsonFile, TEST_VALUE } from "./support/cookieFiles.ts";

const TIMEOUT = 60_000;

describe("no cookie value leaves the engine and the keychain", () => {
  let dir: string;
  let core: CookieCore;
  let stderr: string[];
  let spy: MockInstance;

  const file = jsonFile([
    { name: "session", domain: "shop.example", httpOnly: true, days: 30 },
    { name: "gone", domain: "shop.example", days: -1 },
    { name: "far", domain: "shop.de", days: 500 },
  ]);

  // The app database files and the socket folder: what the core writes.
  async function coreFilesHolding(): Promise<string[]> {
    const databases = (await filesHolding(dir, TEST_VALUE)).filter((path) => path.startsWith(join(dir, "app.db")));
    return [...databases, ...(await filesHolding(core.socketFolder, TEST_VALUE))];
  }

  function tableText(): string {
    return JSON.stringify(core.db.prepare("SELECT * FROM cookie_imports").all());
  }

  function expectNoValueLogged(): void {
    expect(stderr.join("")).not.toContain(TEST_VALUE);
    expect(stderr.some((line) => line.startsWith("cookie "))).toBe(true);
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-leak-"));
    core = await startCookieCore(dir);
    stderr = [];
    const write = process.stderr.write.bind(process.stderr);
    spy = vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array, ...rest: unknown[]) => {
      stderr.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return (write as (chunk: string | Uint8Array, ...args: unknown[]) => boolean)(chunk, ...rest);
    });
  });

  afterEach(async () => {
    spy.mockRestore();
    await core.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("the scan finds a value in a nested file", async () => {
    await mkdir(join(dir, "nested"), { recursive: true });
    await writeFile(join(dir, "nested", "probe.bin"), `x${TEST_VALUE}x`);
    expect(await filesHolding(dir, TEST_VALUE)).toEqual([join(dir, "nested", "probe.bin")]);
  });

  it("keeps the pending payload out of every file, before and after a failed and a good launch (R8, R14)", { timeout: TIMEOUT }, async () => {
    const profile = await core.profiles.create({ name: "Pending", deviceProfileId: "dev-desktop" });
    const queued = await importFile(core, profile.id, file);
    expect(queued.status).toBe(200);
    expect(queued.body).not.toContain(TEST_VALUE);
    expect(await filesHolding(dir, TEST_VALUE)).toEqual([]);
    expect(await filesHolding(profile.userDataDir, TEST_VALUE)).toEqual([]);

    core.control.failNext = true;
    await expect(core.sessions.launch(profile.id)).rejects.toThrow();
    expect(await handoffFiles(core)).toEqual([]);
    expect(await filesHolding(dir, TEST_VALUE)).toEqual([]);

    await core.sessions.launch(profile.id);
    expect(core.launches.at(-1)?.handoff?.cookies).toHaveLength(2);
    expect(await handoffFiles(core)).toEqual([]);
    expect(await coreFilesHolding()).toEqual([]);
    expect(tableText()).not.toContain(TEST_VALUE);
    const state = await rawRequest(core.port, "GET", `/api/profiles/${profile.id}/cookies`);
    expect(state.body).not.toContain(TEST_VALUE);
    expectNoValueLogged();
  });

  it("logs and stores no value for a live import, a dry run and an export (R14)", { timeout: TIMEOUT }, async () => {
    const profile = await core.profiles.create({ name: "Live", deviceProfileId: "dev-desktop" });
    await core.sessions.launch(profile.id);
    const preview = await importFile(core, profile.id, file, "?dryRun=true");
    const written = await importFile(core, profile.id, file, "?mode=replace");
    expect(written.status).toBe(200);
    for (const answer of [preview, written]) expect(answer.body).not.toContain(TEST_VALUE);
    const exported = await rawRequest(core.port, "POST", `/api/profiles/${profile.id}/cookies/export`, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ format: "netscape" }),
    });
    expect(exported.body).toContain(TEST_VALUE);
    expect(tableText()).not.toContain(TEST_VALUE);
    expect(await coreFilesHolding()).toEqual([]);
    expectNoValueLogged();
  });
});
