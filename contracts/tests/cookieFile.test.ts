import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CookieFileError, formatCookieFile, parseCookieFile, type Cookie, type ParsedCookieFile } from "../src/index.ts";

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/cookies/${name}`, import.meta.url), "utf8");
}

function cookiesOf(file: ParsedCookieFile) {
  return file.entries.map((entry) => entry.cookie);
}

describe("parseCookieFile, JSON (R1)", () => {
  it("reads the extension shape with hostOnly, session, sameSite, milliseconds and partitionKey", () => {
    const file = parseCookieFile(fixture("extension.json"));
    expect(file.format).toBe("json");
    expect(cookiesOf(file)).toEqual([
      { name: "prefs", value: "theme=dark", domain: ".example.com", path: "/", expires: 1999999999.5, httpOnly: false, secure: true, sameSite: "None" },
      { name: "sid", value: "abc", domain: "www.example.com", path: "/app", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" },
      { name: "wide", value: "1", domain: ".example.org", path: "/", expires: 1999999999, httpOnly: false, secure: false, sameSite: "Unspecified" },
      {
        name: "__Host-part",
        value: "p",
        domain: "chips.example",
        path: "/",
        expires: 1999999999,
        httpOnly: false,
        secure: true,
        sameSite: "None",
        partitionKey: { topLevelSite: "https://top.example", hasCrossSiteAncestor: false },
      },
      undefined,
    ]);
    expect(file.entries[4]).toEqual({ index: 4, name: "", domain: "nope.example", path: "", skip: "invalid_entry" });
    expect(file.ignoredFields).toEqual(["storeId", "id"]);
    expect(file.notes).toEqual(["1 expiry value was in milliseconds. The import divided it by 1000."]);
  });

  it("reads the engine shape, a string partitionKey and a url with no domain", () => {
    const file = parseCookieFile(fixture("engine.json"));
    expect(cookiesOf(file)).toEqual([
      { name: "auth", value: "t1", domain: "shop.example.de", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Strict" },
      {
        name: "lang",
        value: "de",
        domain: ".example.de",
        path: "/",
        expires: 1999999999,
        httpOnly: false,
        secure: true,
        sameSite: "Lax",
        partitionKey: { topLevelSite: "https://example.de", hasCrossSiteAncestor: false },
      },
      {
        name: "viaUrl",
        value: "u",
        url: "https://api.example.com/v1/",
        domain: "api.example.com",
        path: "/v1/",
        expires: 1999999999,
        httpOnly: false,
        secure: true,
        sameSite: "None",
      },
    ]);
    expect(file.ignoredFields).toEqual(["size", "priority", "sameParty", "sourceScheme", "sourcePort"]);
  });

  it("reads the cookies of a storageState object and names the other keys", () => {
    const file = parseCookieFile(fixture("storage-state.json"));
    expect(cookiesOf(file)).toEqual([
      { name: "pw", value: "1", domain: "localhost", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" },
      { name: "pw2", value: "2", domain: ".example.co.uk", path: "/", expires: 1999999999, httpOnly: true, secure: true, sameSite: "None" },
    ]);
    expect(file.notes).toEqual(["The import ignored the keys origins of the JSON object."]);
  });

  it("drops a byte order mark, reads sameSite in any case and defaults the path", () => {
    const file = parseCookieFile('\uFEFF[{"name":"a","value":"b","domain":"x.test","sameSite":"STRICT"}]');
    expect(cookiesOf(file)).toEqual([{ name: "a", value: "b", domain: "x.test", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Strict" }]);
  });

  it("skips an entry with no domain and no url, or an unknown sameSite", () => {
    const file = parseCookieFile('[{"name":"a","value":"b"},{"name":"c","value":"d","domain":"x.test","sameSite":"sometimes"}]');
    expect(file.entries.map((entry) => entry.skip)).toEqual(["invalid_entry", "invalid_entry"]);
  });

  it("refuses broken JSON with the position of the first error", () => {
    const error = (() => {
      try {
        parseCookieFile('[{"name": "a",}]');
      } catch (caught) {
        return caught;
      }
      throw new Error("no error");
    })();
    expect(error).toBeInstanceOf(CookieFileError);
    expect((error as CookieFileError).code).toBe("invalid_cookie_file");
    expect((error as CookieFileError).position).toMatch(/position|line/);
  });

  it("refuses an object with no cookies array", () => {
    expect(() => parseCookieFile('{"origins": []}')).toThrow(CookieFileError);
  });
});

describe("parseCookieFile, Netscape (R2)", () => {
  it("reads #HttpOnly_ lines, comments, CRLF and expiry 0, and skips a bad line by its number", () => {
    const file = parseCookieFile(fixture("cookies.txt"));
    expect(file.format).toBe("netscape");
    expect(file.entries).toEqual([
      {
        index: 4,
        name: "prefs",
        domain: ".example.com",
        path: "/",
        cookie: { name: "prefs", value: "theme=dark", domain: ".example.com", path: "/", expires: 1999999999, httpOnly: false, secure: true, sameSite: "Unspecified" },
      },
      {
        index: 5,
        name: "sid",
        domain: "www.example.com",
        path: "/app",
        cookie: { name: "sid", value: "abc", domain: "www.example.com", path: "/app", expires: -1, httpOnly: true, secure: true, sameSite: "Unspecified" },
      },
      { index: 6, name: "", domain: "", path: "", skip: "malformed_line" },
      {
        index: 7,
        name: "empty",
        domain: ".example.net",
        path: "/",
        cookie: { name: "empty", value: "", domain: ".example.net", path: "/", expires: 1999999999, httpOnly: false, secure: false, sameSite: "Unspecified" },
      },
    ]);
  });

  it("refuses a file that is neither JSON nor Netscape", () => {
    expect(() => parseCookieFile("hello world\nsecond line")).toThrow(/line 1/);
  });

  it("reads a file with only comments as an empty file", () => {
    expect(parseCookieFile("# Netscape HTTP Cookie File\n").entries).toEqual([]);
  });

  it("parses as Netscape when the caller names the format", () => {
    expect(parseCookieFile("x.test\tFALSE\t/\tFALSE\t0\ta\tb\n", "netscape").entries).toHaveLength(1);
  });
});

const JAR: Cookie[] = [
  { name: "prefs", value: "theme=dark", domain: ".example.com", path: "/", expires: 1999999999, httpOnly: false, secure: true, sameSite: "None" },
  { name: "sid", value: "abc", domain: "www.example.com", path: "/app", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" },
  { name: "plain", value: "1", domain: "other.test", path: "/", expires: 1999999999, httpOnly: false, secure: false, sameSite: "Unspecified" },
  {
    name: "part",
    value: "p",
    domain: "chips.example",
    path: "/",
    expires: 1999999999,
    httpOnly: false,
    secure: true,
    sameSite: "None",
    partitionKey: { topLevelSite: "https://top.example", hasCrossSiteAncestor: true },
  },
  { name: "tabbed", value: "a\tb", domain: "other.test", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Unspecified" },
];

describe("formatCookieFile, JSON (R3 codec part)", () => {
  it("writes the extension shape that parses back to the same cookies", () => {
    const exported = formatCookieFile(JAR, "json");
    expect(exported.count).toBe(5);
    const entries = JSON.parse(exported.text) as Record<string, unknown>[];
    expect(entries[1]).toEqual({ domain: "www.example.com", hostOnly: true, httpOnly: true, name: "sid", path: "/app", sameSite: "lax", secure: true, session: true, value: "abc" });
    expect(entries[0]).toMatchObject({ expirationDate: 1999999999, hostOnly: false, sameSite: "no_restriction", session: false });
    expect(entries[3]?.partitionKey).toEqual({ topLevelSite: "https://top.example", hasCrossSiteAncestor: true });
    expect(exported.text.startsWith('[\n  {\n    "domain"')).toBe(true);
    expect(cookiesOf(parseCookieFile(exported.text))).toEqual(JAR);
  });

  it("keeps a domain and its subdomains under the filter", () => {
    const exported = formatCookieFile(JAR, "json", ["example.com"]);
    expect((JSON.parse(exported.text) as { name: string }[]).map((entry) => entry.name)).toEqual(["prefs", "sid"]);
  });
});

describe("formatCookieFile, Netscape (R4)", () => {
  it("writes the header and #HttpOnly_, and leaves out and counts what it cannot hold", () => {
    const exported = formatCookieFile(JAR, "netscape");
    expect(exported.text).toBe(
      [
        "# Netscape HTTP Cookie File",
        ".example.com\tTRUE\t/\tTRUE\t1999999999\tprefs\ttheme=dark",
        "#HttpOnly_www.example.com\tFALSE\t/app\tTRUE\t0\tsid\tabc",
        "other.test\tFALSE\t/\tFALSE\t1999999999\tplain\t1",
        "",
      ].join("\n"),
    );
    expect(exported.count).toBe(3);
    expect(exported.leftOut).toEqual({ partitioned: 1, unrepresentable: 1, sameSiteLost: 2 });
  });

  it("parses back to the same cookies with SameSite unspecified", () => {
    const back = cookiesOf(parseCookieFile(formatCookieFile(JAR.slice(0, 3), "netscape").text));
    expect(back).toEqual(JAR.slice(0, 3).map((cookie) => ({ ...cookie, sameSite: "Unspecified" })));
  });
});
