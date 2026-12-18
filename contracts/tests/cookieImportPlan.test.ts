import { describe, expect, it } from "vitest";
import {
  assertCookieFileSize,
  COOKIE_FILE_MAX_BYTES,
  cookieCountryWarnings,
  CookieFileError,
  parseCookieFile,
  planCookieImport,
  writtenReport,
  type Cookie,
  type CookieInput,
} from "../src/index.ts";

const NOW = 1_800_000_000;
const DAY = 86_400;
const OPTIONS = { nowSeconds: NOW, mode: "merge" as const, exitCountry: "US" };

function json(entries: object[]): string {
  return JSON.stringify(entries);
}

function entry(name: string, extra: object = {}): object {
  return { name, value: "v", domain: "site.test", path: "/", expires: NOW + DAY, ...extra };
}

describe("planCookieImport (R11, R13)", () => {
  it("gives every status and reason of 2.6 in input order, with no value", () => {
    const file = parseCookieFile(
      json([
        entry("ok"),
        { value: "no name", domain: "site.test" },
        entry("old", { expires: NOW - 1 }),
        entry("big", { value: "x".repeat(4096) }),
        entry("longdomain", { domain: `${"d".repeat(1020)}.test` }),
        entry("dup", { value: "first" }),
        entry("dup", { value: "second" }),
        entry("now", { expires: NOW }),
      ]),
    );
    const plan = planCookieImport(file, OPTIONS);
    expect(plan.report.state).toBe("preview");
    expect(plan.report.entries.map(({ index, name, status, reason }) => ({ index, name, status, reason }))).toEqual([
      { index: 0, name: "ok", status: "ready", reason: undefined },
      { index: 1, name: "", status: "skipped", reason: "invalid_entry" },
      { index: 2, name: "old", status: "skipped", reason: "expired" },
      { index: 3, name: "big", status: "skipped", reason: "too_large" },
      { index: 4, name: "longdomain", status: "skipped", reason: "too_large" },
      { index: 5, name: "dup", status: "skipped", reason: "duplicate" },
      { index: 6, name: "dup", status: "ready", reason: undefined },
      { index: 7, name: "now", status: "skipped", reason: "expired" },
    ]);
    expect(plan.accepted.map(({ index, cookie }) => [index, cookie.value])).toEqual([
      [0, "v"],
      [6, "second"],
    ]);
    expect(plan.report.summary).toMatchObject({ ready: 2, skipped: 6, written: 0, refused: 0, evicted: 0 });
    expect(JSON.stringify(plan.report)).not.toContain("second");
  });

  it("keeps one name in two partitions as two cookies", () => {
    const part = (site: string) => entry("p", { secure: true, partitionKey: { topLevelSite: site, hasCrossSiteAncestor: false } });
    const plan = planCookieImport(parseCookieFile(json([part("https://a.test"), part("https://b.test"), entry("p")])), OPTIONS);
    expect(plan.report.entries.map((item) => item.status)).toEqual(["ready", "ready", "ready"]);
  });

  it("skips a malformed Netscape line by its line number", () => {
    const plan = planCookieImport(parseCookieFile(`site.test\tFALSE\t/\tFALSE\t0\ta\tb\nbad line\n`), OPTIONS);
    expect(plan.report.entries).toEqual([
      { index: 1, name: "a", domain: "site.test", path: "/", status: "ready" },
      { index: 2, name: "", domain: "", path: "", status: "skipped", reason: "malformed_line" },
    ]);
  });

  it("writes an expiry past 400 days and warns expiry_clamped", () => {
    const plan = planCookieImport(parseCookieFile(json([entry("far", { expires: NOW + 401 * DAY }), entry("near")])), OPTIONS);
    expect(plan.report.entries.map((item) => item.status)).toEqual(["ready", "ready"]);
    expect(plan.report.summary.warnings).toContainEqual({
      code: "expiry_clamped",
      message: "1 cookie expires more than 400 days ahead. Chromium cuts the expiry to 400 days.",
      count: 1,
    });
  });

  it("warns about ignored fields and milliseconds", () => {
    const plan = planCookieImport(parseCookieFile(json([entry("a", { storeId: "0", expires: (NOW + DAY) * 1000 })])), OPTIONS);
    expect(plan.report.summary.warnings.map((warning) => warning.code)).toEqual(["ignored_fields", "note"]);
    expect(plan.accepted[0]?.cookie.expires).toBe(NOW + DAY);
  });

  it("refuses more than 3,300 entries and takes 3,300", () => {
    const many = (count: number) => json(Array.from({ length: count }, (_, index) => entry(`c${index}`)));
    expect(planCookieImport(parseCookieFile(many(3300)), OPTIONS).accepted).toHaveLength(3300);
    expect(() => planCookieImport(parseCookieFile(many(3301)), OPTIONS)).toThrow(
      expect.objectContaining({ code: "too_many_cookies" }) as unknown as Error,
    );
  });

  it("refuses a file over 4 MiB", () => {
    expect(() => assertCookieFileSize(COOKIE_FILE_MAX_BYTES)).not.toThrow();
    expect(() => assertCookieFileSize(COOKIE_FILE_MAX_BYTES + 1)).toThrow(CookieFileError);
  });
});

describe("cookieCountryWarnings (R15)", () => {
  it("warns once per country for .de cookies on a US exit", () => {
    const domains = [...Array.from({ length: 41 }, () => ".example.de"), "shop.example.com", ".example.fr"];
    expect(cookieCountryWarnings(domains, "US")).toEqual([
      { code: "country_mismatch", message: "41 cookies are for .de sites. The proxy last exited in US.", count: 41, country: "DE" },
      { code: "country_mismatch", message: "1 cookie is for .fr sites. The proxy last exited in US.", count: 1, country: "FR" },
    ]);
  });

  it("gives no warning for a generic TLD or the exit country, and reads uk as GB", () => {
    expect(cookieCountryWarnings([".example.com", "a.example.org", "localhost", "127.0.0.1", ".example.us"], "US")).toEqual([]);
    expect(cookieCountryWarnings([".example.co.uk"], "gb")).toEqual([]);
  });

  it("says so with no exit country", () => {
    expect(cookieCountryWarnings([".example.de"], null)).toEqual([{ code: "no_exit_country", message: "No proxy exit country to compare." }]);
  });

  it("reaches the plan, which still accepts the cookies", () => {
    const plan = planCookieImport(parseCookieFile(json([entry("a", { domain: ".example.de" })])), OPTIONS);
    expect(plan.accepted).toHaveLength(1);
    expect(plan.report.summary.warnings.map((warning) => warning.country)).toEqual(["DE"]);
  });
});

function jarCookie(input: CookieInput): Cookie {
  return {
    name: input.name,
    value: input.value,
    domain: input.domain ?? "",
    path: input.path ?? "/",
    expires: input.expires ?? -1,
    httpOnly: false,
    secure: false,
    sameSite: "Unspecified",
  };
}

describe("writtenReport (R13)", () => {
  it("marks refused with the engine reason, evicted when missing from the jar, else written", () => {
    const plan = planCookieImport(parseCookieFile(json([entry("a"), entry("bad"), entry("gone"), entry("old", { expires: 1 }), entry("late")])), OPTIONS);
    const a = plan.accepted[0]?.cookie;
    const results = [
      { name: "a", domain: "site.test", path: "/", ok: true },
      { name: "bad", domain: "site.test", path: "/", ok: false, reason: "EXCLUDE_INVALID_DOMAIN" },
      { name: "gone", domain: "site.test", path: "/", ok: true },
    ];
    const jar = [jarCookie(a as CookieInput)];
    const report = writtenReport(plan.report, plan.accepted, results, jar, "written");
    expect(report.state).toBe("written");
    expect(report.entries.map(({ name, status, reason }) => ({ name, status, reason }))).toEqual([
      { name: "a", status: "written", reason: undefined },
      { name: "bad", status: "refused", reason: "EXCLUDE_INVALID_DOMAIN" },
      { name: "gone", status: "evicted", reason: undefined },
      { name: "old", status: "skipped", reason: "expired" },
      { name: "late", status: "ready", reason: undefined },
    ]);
    expect(report.summary).toMatchObject({ ready: 1, written: 1, refused: 1, skipped: 1, evicted: 1 });
    expect(report.summary.warnings).toEqual(plan.report.summary.warnings);
  });

  it("refuses more results than accepted cookies", () => {
    const plan = planCookieImport(parseCookieFile(json([entry("a")])), OPTIONS);
    const result = { name: "a", domain: "site.test", path: "/", ok: true };
    expect(() => writtenReport(plan.report, plan.accepted, [result, result], [], "applied")).toThrow(/2 cookie results for 1/);
  });
});
