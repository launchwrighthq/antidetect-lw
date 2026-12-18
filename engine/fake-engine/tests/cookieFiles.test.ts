import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CookieImportHandoff, CookieInput } from "@antidetect/contracts";
import { cookieImportPathArg, readCookieImportFile } from "../src/cookieImportFile.ts";
import { SITE_COOKIE_LIMIT } from "../src/cookieJar.ts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";
import { launchedOn } from "./support/engine.ts";

// Partitioned cookies, the per-site limit and the startup cookie import of
// cookie-import-export spec 2.4 and 2.5 (R10).
const TOP_A = { topLevelSite: "https://a.example", hasCrossSiteAncestor: false };
const TOP_B = { topLevelSite: "https://b.example", hasCrossSiteAncestor: true };

function partitioned(value: string, partitionKey: CookieInput["partitionKey"]): CookieInput {
  return { name: "chips", value, domain: "widget.example", path: "/", secure: true, sameSite: "None", expires: 2_000_000_000, partitionKey };
}

function launch(engine: FakeEngine) {
  return engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
}

describe("partitioned cookies", () => {
  it("returns the partitionKey a cookie was written with", () => {
    const engine = launchedOn("");
    expect(engine.setCookies({ cookies: [partitioned("1", TOP_A)] }).results).toEqual([{ name: "chips", domain: "widget.example", path: "/", ok: true }]);
    expect(engine.getCookies({}).cookies).toEqual([
      { name: "chips", value: "1", domain: "widget.example", path: "/", expires: 2_000_000_000, httpOnly: false, secure: true, sameSite: "None", partitionKey: TOP_A },
    ]);
  });

  it("keeps one name in two partitions as two cookies on the per-URL read", () => {
    const engine = launchedOn("");
    engine.setCookies({ cookies: [partitioned("1", TOP_A), partitioned("2", TOP_B), { ...partitioned("3", undefined), partitionKey: undefined }] });
    const cookies = engine.getCookies({ urls: ["https://widget.example/"] }).cookies;
    expect(cookies.map((cookie) => [cookie.value, cookie.partitionKey?.topLevelSite])).toEqual([
      ["1", "https://a.example"],
      ["2", "https://b.example"],
      ["3", undefined],
    ]);
    expect("partitionKey" in (cookies[2] ?? {})).toBe(false);
  });

  it("refuses a partitioned cookie that is not secure, and a key that does not parse", () => {
    const engine = launchedOn("");
    const { results } = engine.setCookies({
      cookies: [
        { ...partitioned("1", TOP_A), secure: false, sameSite: "Lax" },
        partitioned("2", { topLevelSite: "not a site", hasCrossSiteAncestor: false }),
      ],
    });
    expect(results.map((result) => result.reason)).toEqual(["EXCLUDE_INVALID_PARTITIONED", "INVALID_INPUT: partitionKey"]);
    expect(engine.getCookies({}).cookies).toEqual([]);
  });
});

describe("the per-site cookie limit", () => {
  it("evicts the oldest cookie of the site past the limit", () => {
    const engine = launchedOn("");
    const cookies = Array.from({ length: SITE_COOKIE_LIMIT + 1 }, (_, index) => ({ name: `c${index}`, value: "v", domain: ".shop.example" }));
    engine.setCookies({ cookies: [{ name: "other", value: "v", domain: "other.example" }, ...cookies] });
    const names = engine.getCookies({}).cookies.map((cookie) => cookie.name);
    expect(names).toHaveLength(SITE_COOKIE_LIMIT + 1);
    expect(names).toContain("other");
    expect(names).not.toContain("c0");
    expect(names).toContain(`c${SITE_COOKIE_LIMIT}`);
  });

  it("does not evict when a write replaces a stored cookie", () => {
    const engine = launchedOn("");
    const cookies = Array.from({ length: SITE_COOKIE_LIMIT }, (_, index) => ({ name: `c${index}`, value: "v", domain: ".shop.example" }));
    engine.setCookies({ cookies: [...cookies, { name: "c5", value: "new", domain: ".shop.example" }] });
    expect(engine.getCookies({}).cookies).toHaveLength(SITE_COOKIE_LIMIT);
  });
});

describe("the startup cookie import", () => {
  let dir: string | undefined;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function handoffFile(content: string): string {
    dir = mkdtempSync(join(tmpdir(), "fake-cookie-import-"));
    const path = join(dir, "cookies.json");
    writeFileSync(path, content, { mode: 0o600 });
    return path;
  }

  const HANDOFF: CookieImportHandoff = {
    mode: "merge",
    cookies: [
      { name: "sid", value: "imported", domain: "example.com", httpOnly: true, secure: true, expires: 2_000_000_000 },
      { name: "bad", value: "x", domain: "example.com", url: "ftp://example.com/" },
    ],
  };

  it("reads the switch path from the arguments", () => {
    expect(cookieImportPathArg(["--socket", "/s", "--antidetect-cookie-import=/run/a.json"])).toBe("/run/a.json");
    expect(cookieImportPathArg(["--socket", "/s"])).toBeUndefined();
    expect(() => cookieImportPathArg(["--antidetect-cookie-import="])).toThrow(/needs a file path/);
  });

  it("reads the handoff file and deletes it at once", () => {
    const path = handoffFile(JSON.stringify(HANDOFF));
    expect(readCookieImportFile(path)).toEqual(HANDOFF);
    expect(existsSync(path)).toBe(false);
  });

  it("deletes a handoff file that does not parse", () => {
    const path = handoffFile('{"mode":"sideways","cookies":[]}');
    expect(() => readCookieImportFile(path)).toThrow(/not a CookieImportHandoff/);
    expect(existsSync(path)).toBe(false);
  });

  it("applies the import on the first launch, before any page, and answers cookieImport once", () => {
    const engine = new FakeEngine({ cookieImport: HANDOFF });
    const first = launch(engine);
    expect(first.cookieImport).toEqual([
      { name: "sid", domain: "example.com", path: "/", ok: true },
      { name: "bad", domain: "example.com", path: "/", ok: false, reason: "EXCLUDE_NONCOOKIEABLE_SCHEME" },
    ]);
    expect(engine.getCookies({ urls: ["https://example.com/"] }).cookies.map((cookie) => cookie.value)).toEqual(["imported"]);
    engine.startNetworkCapture({});
    engine.navigate({ url: "https://example.com/" });
    const doc = engine.readCapturedRequests({}).requests[0];
    expect(doc?.rawRequestHeaders?.find((item) => item.name.toLowerCase() === "cookie")?.value).toBe("sid=imported");
    const second = launch(engine);
    expect(second.cookieImport).toBeUndefined();
    expect(engine.getCookies({}).cookies).toEqual([]);
  });

  it("applies a replace import into an empty jar", () => {
    const engine = new FakeEngine({ cookieImport: { ...HANDOFF, mode: "replace" } });
    expect(launch(engine).cookieImport?.filter((result) => result.ok)).toHaveLength(1);
    expect(engine.getCookies({}).cookies.map((cookie) => cookie.name)).toEqual(["sid"]);
  });
});
