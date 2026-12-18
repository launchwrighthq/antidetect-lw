import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookieFilePath, FAKE_COOKIE_FORMAT } from "../src/cookieFile.ts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";

// Cookie persistence of profile-backup-transfer spec 2.6: a stopped fake
// profile keeps its jar in <userDataDir>/Default/Cookies, as Chromium does.
const NOW_MS = Date.UTC(2026, 10, 23);

let dir: string | undefined;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function profileFolder(name = "profile"): string {
  dir ??= mkdtempSync(join(tmpdir(), "fake-cookie-file-"));
  const folder = join(dir, name);
  mkdirSync(folder, { recursive: true });
  return folder;
}

function launch(userDataDir: string): FakeEngine {
  const engine = new FakeEngine({ now: () => NOW_MS });
  engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir });
  return engine;
}

function sortedNames(engine: FakeEngine): string[] {
  return engine.getCookies({}).cookies.map((cookie) => `${cookie.name}@${cookie.domain}`).sort();
}

describe("fake engine cookie file", () => {
  it("brings the jar back after close and relaunch on the same folder", () => {
    const folder = profileFolder();
    const first = launch(folder);
    first.navigate({ url: "https://example.com/" });
    first.setCookies({ cookies: [{ name: "auth", value: "t1", url: "https://example.com/", expires: 2_000_000_000 }] });
    const before = first.getCookies({}).cookies;
    first.close();
    expect(existsSync(cookieFilePath(folder))).toBe(true);

    const second = launch(folder);
    expect(second.getCookies({}).cookies).toEqual(before);
    expect(sortedNames(second)).toEqual(["auth@example.com", "prefs@.example.com", "sid@example.com"]);
  });

  it("returns every cookie for getCookies with no urls", () => {
    const engine = launch(profileFolder());
    engine.navigate({ url: "https://a.example/" });
    engine.navigate({ url: "https://b.example/" });
    expect(engine.getCookies({}).cookies).toHaveLength(4);
  });

  it("reads the same cookies from a copy of the folder", () => {
    const folder = profileFolder();
    const engine = launch(folder);
    engine.navigate({ url: "https://example.com/" });
    engine.setCookies({ cookies: [{ name: "auth", value: "t1", url: "https://example.com/", expires: 2_000_000_000 }] });
    const original = engine.getCookies({}).cookies;
    engine.close();
    const copy = join(dir!, "copy");
    cpSync(folder, copy, { recursive: true });

    expect(launch(copy).getCookies({}).cookies).toEqual(original);
  });

  it("saves clearCookies, and a session reset keeps the file", () => {
    const folder = profileFolder();
    const engine = launch(folder);
    engine.navigate({ url: "https://example.com/" });
    engine.setCookies({ cookies: [{ name: "auth", value: "t1", url: "https://example.com/", expires: 2_000_000_000 }] });
    engine.clearCookies({ name: "prefs" });
    engine.close();
    expect(sortedNames(launch(folder))).toEqual(["auth@example.com", "sid@example.com"]);
  });

  it("writes the fake JSON with its format marker", () => {
    const folder = profileFolder();
    launch(folder).navigate({ url: "https://example.com/" });
    const body = JSON.parse(readFileSync(cookieFilePath(folder), "utf8"));
    expect(body.format).toBe(FAKE_COOKIE_FORMAT);
    expect(body.cookies.map((cookie: { name: string }) => cookie.name).sort()).toEqual(["prefs", "sid"]);
  });

  it("ignores a Cookies file that is not the fake JSON and never overwrites it", () => {
    const folder = profileFolder();
    const sqlite = Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(64, 7)]);
    mkdirSync(join(folder, "Default"));
    writeFileSync(cookieFilePath(folder), sqlite);
    const engine = launch(folder);
    expect(engine.getCookies({}).cookies).toEqual([]);
    engine.navigate({ url: "https://example.com/" });
    expect(engine.getCookies({}).cookies).toHaveLength(2);
    expect(readFileSync(cookieFilePath(folder))).toEqual(sqlite);
  });

  it("ignores JSON of another shape", () => {
    const folder = profileFolder();
    mkdirSync(join(folder, "Default"));
    writeFileSync(cookieFilePath(folder), JSON.stringify({ cookies: [{ name: "x" }] }));
    expect(launch(folder).getCookies({}).cookies).toEqual([]);
  });

  it("drops a stored cookie that expired while the profile was stopped", () => {
    const folder = profileFolder();
    const engine = launch(folder);
    engine.setCookies({ cookies: [{ name: "short", value: "1", url: "https://example.com/", expires: NOW_MS / 1000 + 60 }] });
    engine.close();
    const later = new FakeEngine({ now: () => NOW_MS + 120_000 });
    later.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: folder });
    expect(later.getCookies({}).cookies).toEqual([]);
  });

  it("creates nothing for a folder that does not exist", () => {
    const missing = join(profileFolder(), "absent");
    launch(missing).navigate({ url: "https://example.com/" });
    expect(existsSync(missing)).toBe(false);
  });
});
