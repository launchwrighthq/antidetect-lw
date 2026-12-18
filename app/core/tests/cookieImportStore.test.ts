// The cookie import rows and keychain payload (cookie spec 2.5, R7, R8), the
// handoff file (mode 0600, deleted after use) and the local Host check (D12).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isLocalHost, type CookieImportReport, type CookieInput } from "@antidetect/contracts";
import { openDatabase, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain, type KeychainStore } from "@antidetect/proxy";
import { CookieImportStore, cookieImportKey } from "../src/cookieImportStore.ts";
import { removeCookieHandoff, writeCookieHandoff } from "../src/cookieHandoff.ts";
import { acceptedOf } from "../src/pendingCookieImport.ts";
import { queuePendingCookieImport } from "../src/transfer/pendingCookieImport.ts";

const VALUE = "store-test-value-5d1e";

function pendingReport(names: string[]): CookieImportReport {
  return {
    state: "pending",
    format: "json",
    mode: "merge",
    entries: [
      ...names.map((name, index) => ({ index, name, domain: "shop.example", path: "/", status: "ready" as const })),
      { index: names.length, name: "old", domain: "shop.example", path: "/", status: "skipped", reason: "expired" },
    ],
    summary: { ready: names.length, written: 0, refused: 0, skipped: 1, evicted: 0, warnings: [] },
  };
}

function cookiesFor(names: string[]): CookieInput[] {
  return names.map((name) => ({ name, value: `${VALUE}-${name}`, domain: "shop.example", path: "/" }));
}

describe("cookie import store", () => {
  let dir: string;
  let db: Db;
  let keychain: KeychainStore;
  let store: CookieImportStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-store-"));
    db = openDatabase(join(dir, "app.db"));
    keychain = createInMemoryKeychain();
    store = new CookieImportStore(db, keychain);
  });

  afterEach(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("queues a pending import with the payload in the keychain and no value in the row", async () => {
    const pending = await store.queue("p1", pendingReport(["a", "b"]), cookiesFor(["a", "b"]));
    expect(pending).toMatchObject({ format: "json", mode: "merge", ready: 2, skipped: 1 });
    expect(store.pending("p1")).toEqual(pending);
    expect(JSON.parse((await keychain.get(cookieImportKey("p1"))) ?? "[]")).toHaveLength(2);
    const rows = db.prepare("SELECT * FROM cookie_imports").all();
    expect(JSON.stringify(rows)).not.toContain(VALUE);
  });

  it("replaces a pending import with a second one", async () => {
    const first = await store.queue("p1", pendingReport(["a"]), cookiesFor(["a"]));
    const second = await store.queue("p1", pendingReport(["b", "c"]), cookiesFor(["b", "c"]));
    expect(store.pending("p1")?.id).toBe(second.id);
    const states = db.prepare("SELECT id, state FROM cookie_imports ORDER BY rowid").all();
    expect(states).toEqual([
      { id: first.id, state: "cancelled" },
      { id: second.id, state: "pending" },
    ]);
    expect(JSON.parse((await keychain.get(cookieImportKey("p1"))) ?? "[]")).toHaveLength(2);
  });

  it("claims a pending import once, so a second replica gets null", async () => {
    await store.queue("p1", pendingReport(["a"]), cookiesFor(["a"]));
    const otherReplica = new CookieImportStore(db, keychain);
    const claim = await store.claim("p1");
    expect(claim?.cookies).toEqual(cookiesFor(["a"]));
    expect(await otherReplica.claim("p1")).toBeNull();
    expect(store.pending("p1")).toBeNull();
  });

  it("puts a released claim back to pending", async () => {
    await store.queue("p1", pendingReport(["a"]), cookiesFor(["a"]));
    const claim = await store.claim("p1");
    store.release(claim!.id);
    expect(store.pending("p1")?.id).toBe(claim!.id);
    expect(await keychain.get(cookieImportKey("p1"))).not.toBeNull();
  });

  it("finishes a claim with the report and removes the keychain entry", async () => {
    await store.queue("p1", pendingReport(["a"]), cookiesFor(["a"]));
    const claim = await store.claim("p1");
    const report: CookieImportReport = { ...claim!.report, state: "applied" };
    await store.finish(claim!, report);
    expect(store.lastApplied("p1")).toEqual(report);
    expect(store.pending("p1")).toBeNull();
    expect(await keychain.get(cookieImportKey("p1"))).toBeNull();
    expect(await store.claim("p1")).toBeNull();
  });

  it("fails a pending row whose payload is gone instead of applying it", async () => {
    await store.queue("p1", pendingReport(["a"]), cookiesFor(["a"]));
    await keychain.remove(cookieImportKey("p1"));
    expect(await store.claim("p1")).toBeNull();
    expect(db.prepare("SELECT state FROM cookie_imports").get()).toEqual({ state: "failed" });
  });

  it("cancels a pending import and removes the keychain entry", async () => {
    await store.queue("p1", pendingReport(["a"]), cookiesFor(["a"]));
    expect(await store.cancel("p1")).toBe(true);
    expect(store.pending("p1")).toBeNull();
    expect(await keychain.get(cookieImportKey("p1"))).toBeNull();
    expect(await store.cancel("p1")).toBe(false);
  });

  it("removes every row and the keychain entry of a profile", async () => {
    await store.queue("p1", pendingReport(["a"]), cookiesFor(["a"]));
    store.recordLive("p1", { ...pendingReport(["b"]), state: "written" });
    store.recordLive("p2", { ...pendingReport(["c"]), state: "written" });
    await store.removeForProfile("p1");
    expect(db.prepare("SELECT profile_id FROM cookie_imports").all()).toEqual([{ profile_id: "p2" }]);
    expect(await keychain.get(cookieImportKey("p1"))).toBeNull();
  });

  it("keeps the last live import as the last applied report", async () => {
    const live: CookieImportReport = { ...pendingReport(["a"]), state: "written" };
    store.recordLive("p1", live);
    expect(store.lastApplied("p1")).toEqual(live);
  });

  it("pairs the ready entries with the payload cookies in order", async () => {
    await store.queue("p1", pendingReport(["a", "b"]), cookiesFor(["a", "b"]));
    const claim = await store.claim("p1");
    expect(acceptedOf(claim!).map((item) => [item.index, item.cookie.name])).toEqual([
      [0, "a"],
      [1, "b"],
    ]);
  });

  it("claims a row a backup restore queued, with the archive entries read by the codec", async () => {
    const archived = [
      { name: "sid", value: VALUE, domain: ".shop.example", path: "/", hostOnly: false, secure: true, httpOnly: true, sameSite: "lax", session: false, expirationDate: 4102444800 },
      { name: "nodomain", value: "x" },
    ];
    await queuePendingCookieImport(db, keychain, "p1", archived);
    expect(store.pending("p1")).toMatchObject({ mode: "replace", ready: 2 });
    const claim = await store.claim("p1");
    expect(claim!.report.mode).toBe("replace");
    expect(claim!.report.entries.map((entry) => entry.status)).toEqual(["ready", "skipped"]);
    expect(claim!.cookies).toEqual([expect.objectContaining({ name: "sid", sameSite: "Lax", expires: 4102444800, httpOnly: true })]);
    expect(acceptedOf(claim!).map((item) => item.index)).toEqual([0]);
  });
});

describe("cookie handoff file", () => {
  it("writes the file with mode 0600 in the private socket folder and deletes it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "antidetect-cookie-handoff-"));
    const host = { platform: "linux" as const, uid: process.getuid!(), runtimeDir: dir, tmpDir: tmpdir() };
    const path = await writeCookieHandoff({ mode: "replace", cookies: cookiesFor(["a"]) }, host);
    expect(path.startsWith(join(dir, "antidetect-lw"))).toBe(true);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, "antidetect-lw"))).mode & 0o777).toBe(0o700);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ mode: "replace", cookies: cookiesFor(["a"]) });
    await removeCookieHandoff(path);
    await removeCookieHandoff(path);
    await expect(stat(path)).rejects.toThrow(/ENOENT/);
    await rm(dir, { recursive: true, force: true });
  });
});

describe("local Host check", () => {
  it.each([
    ["127.0.0.1:4800", true],
    ["localhost:4800", true],
    ["LOCALHOST:4800", true],
    ["[::1]:4800", true],
    ["127.0.0.1:4801", false],
    ["127.0.0.1", false],
    ["evil.example:4800", false],
    ["127.0.0.1.evil.example:4800", false],
    ["", false],
  ])("Host %s is local: %s", (host, local) => {
    expect(isLocalHost(host, 4800)).toBe(local);
  });

  it("refuses a request with no Host", () => {
    expect(isLocalHost(undefined, 4800)).toBe(false);
  });
});
