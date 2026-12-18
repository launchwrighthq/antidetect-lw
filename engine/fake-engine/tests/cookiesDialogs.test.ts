import { describe, expect, it } from "vitest";
import { DIALOG_DELAY_MS, DIALOG_HISTORY_ENTRIES } from "@antidetect/contracts";
import { DialogLog } from "../src/dialogLog.ts";
import { clickRef, header, launchedOn } from "./support/engine.ts";

// Cookie write and the dialog policy of browser-client spec 2.7 (D7, D8).
const FORM_URL = "https://example.com/form";
const NOW_MS = Date.UTC(2026, 10, 20);

describe("setCookies", () => {
  it("sets an httpOnly cookie that the next request carries", () => {
    const engine = launchedOn("");
    const { results } = engine.setCookies({
      cookies: [{ name: "auth", value: "token-1", url: "https://example.com/", httpOnly: true, secure: true, sameSite: "Strict", expires: 2_000_000_000 }],
    });
    expect(results).toEqual([{ name: "auth", domain: "example.com", path: "/", ok: true }]);
    expect(engine.getCookies({ urls: ["https://example.com/"] }).cookies).toEqual([
      { name: "auth", value: "token-1", domain: "example.com", path: "/", expires: 2_000_000_000, httpOnly: true, secure: true, sameSite: "Strict" },
    ]);
    engine.startNetworkCapture({});
    engine.navigate({ url: "https://example.com/" });
    const doc = engine.readCapturedRequests({}).requests[0];
    expect(header(doc?.rawRequestHeaders, "cookie")).toEqual(["auth=token-1"]);
  });

  it("answers each cookie in input order and refuses with the Chromium reason", () => {
    const engine = launchedOn("");
    const { results } = engine.setCookies({
      cookies: [
        { name: "a", value: "1", domain: ".example.com" },
        { name: "b", value: "2" },
        { name: "c", value: "3", url: "http://example.com/", secure: true },
        { name: "d", value: "4", url: "https://example.com/", sameSite: "None" },
        { name: "e", value: "5", url: "https://example.com/", domain: "other.test" },
        { name: "f", value: "6", url: "ftp://example.com/" },
        { name: "g;", value: "7", domain: "example.com" },
      ],
    });
    expect(results.map((result) => [result.name, result.ok, result.reason])).toEqual([
      ["a", true, undefined],
      ["b", false, "EXCLUDE_INVALID_DOMAIN"],
      ["c", false, "EXCLUDE_SECURE_ONLY"],
      ["d", false, "EXCLUDE_SAMESITE_NONE_INSECURE"],
      ["e", false, "EXCLUDE_INVALID_DOMAIN"],
      ["f", false, "EXCLUDE_NONCOOKIEABLE_SCHEME"],
      ["g;", false, "EXCLUDE_DISALLOWED_CHARACTER"],
    ]);
    expect(engine.getCookies({ urls: ["https://www.example.com/"] }).cookies.map((cookie) => cookie.name)).toEqual(["a"]);
  });

  it("takes a jar from getCookies back unchanged", () => {
    const engine = launchedOn(FORM_URL);
    const saved = engine.getCookies({}).cookies;
    engine.clearCookies({});
    expect(engine.setCookies({ cookies: saved }).results.every((result) => result.ok)).toBe(true);
    expect(engine.getCookies({}).cookies).toEqual(saved);
  });

  it("deletes a stored cookie with an expiry in the past", () => {
    const engine = launchedOn(FORM_URL, { now: () => NOW_MS });
    const result = engine.setCookies({ cookies: [{ name: "sid", value: "x", domain: "example.com", secure: true, expires: 1 }] });
    expect(result.results[0]?.ok).toBe(true);
    expect(engine.getCookies({}).cookies.map((cookie) => cookie.name)).toEqual(["prefs"]);
  });
});

describe("clearCookies", () => {
  it("removes by domain with subdomains, by name, or all, and counts them", () => {
    const engine = launchedOn("");
    engine.setCookies({
      cookies: [
        { name: "a", value: "1", domain: "example.com" },
        { name: "b", value: "2", domain: "www.example.com" },
        { name: "a", value: "3", domain: "other.test" },
        { name: "c", value: "4", domain: "other.test" },
      ],
    });
    expect(engine.clearCookies({ domain: "example.com" })).toEqual({ removed: 2 });
    expect(engine.clearCookies({ name: "a" })).toEqual({ removed: 1 });
    expect(engine.clearCookies({})).toEqual({ removed: 1 });
    expect(engine.getCookies({}).cookies).toEqual([]);
  });
});

describe("dialogs", () => {
  it("starts with show: a dialog stays pending", () => {
    const engine = launchedOn(FORM_URL, { now: () => NOW_MS });
    clickRef(engine, "e12");
    expect(engine.readDialogs({}).dialogs).toEqual([
      { seq: 1, type: "alert", message: "Saved as draft", frameId: "f1", url: FORM_URL, action: "show", outcome: "pending", openedAt: NOW_MS },
    ]);
  });

  it("dismisses after a delay inside the default range", () => {
    const engine = launchedOn(FORM_URL, { now: () => NOW_MS, random: () => 0.5 });
    engine.setDialogPolicy({ action: "dismiss" });
    clickRef(engine, "e12");
    const [dialog] = engine.readDialogs({}).dialogs;
    expect(dialog).toMatchObject({ action: "dismiss", outcome: "dismissed" });
    expect((dialog?.closedAt ?? 0) - NOW_MS).toBe((DIALOG_DELAY_MS.min + DIALOG_DELAY_MS.max) / 2);
  });

  it("accepts a beforeunload under dismiss and dismisses the other kinds", () => {
    const log = new DialogLog(() => NOW_MS, () => 0);
    log.setPolicy({ action: "dismiss" });
    const opening = { message: "Leave site?", frameId: "f1", url: FORM_URL };
    expect(log.open({ ...opening, type: "beforeunload" })).toMatchObject({ action: "dismiss", outcome: "accepted" });
    expect(log.open({ ...opening, type: "confirm" })).toMatchObject({ action: "dismiss", outcome: "dismissed" });
    log.setPolicy({ action: "show" });
    expect(log.open({ ...opening, type: "beforeunload" })).toMatchObject({ outcome: "pending" });
  });

  it("accepts a prompt with the policy text, or its default", () => {
    const engine = launchedOn(FORM_URL, { random: () => 0 });
    engine.setDialogPolicy({ action: "accept", promptText: "Alex", minDelayMs: 10, maxDelayMs: 20 });
    clickRef(engine, "e13");
    engine.setDialogPolicy({ action: "accept" });
    clickRef(engine, "e13");
    const dialogs = engine.readDialogs({}).dialogs;
    expect(dialogs.map((dialog) => [dialog.type, dialog.outcome, dialog.defaultPrompt, dialog.promptText])).toEqual([
      ["prompt", "accepted", "guest", "Alex"],
      ["prompt", "accepted", "guest", "guest"],
    ]);
    expect((dialogs[0]?.closedAt ?? 0) - (dialogs[0]?.openedAt ?? 0)).toBe(10);
  });

  it("clamps a delay over the limit and refuses min above max", () => {
    const engine = launchedOn(FORM_URL, { random: () => 1 });
    engine.setDialogPolicy({ action: "dismiss", minDelayMs: 90_000, maxDelayMs: 120_000 });
    clickRef(engine, "e12");
    const [dialog] = engine.readDialogs({}).dialogs;
    expect((dialog?.closedAt ?? 0) - (dialog?.openedAt ?? 0)).toBe(DIALOG_DELAY_MS.limit);
    expect(() => engine.setDialogPolicy({ action: "dismiss", minDelayMs: 3000, maxDelayMs: 1000 })).toThrowError(
      expect.objectContaining({ code: "invalid_argument" }),
    );
  });

  it("keeps the last 200 dialogs and pages by cursor", () => {
    const engine = launchedOn(FORM_URL);
    for (let index = 0; index < DIALOG_HISTORY_ENTRIES + 5; index += 1) clickRef(engine, "e12");
    const all = engine.readDialogs({ limit: 2000 });
    expect(all.dialogs).toHaveLength(DIALOG_HISTORY_ENTRIES);
    expect(all.truncated).toBe(true);
    const tail = engine.readDialogs({ since: 200, limit: 3 });
    expect(tail.dialogs.map((dialog) => dialog.seq)).toEqual([201, 202, 203]);
    expect(tail).toMatchObject({ cursor: 203, truncated: false });
  });
});
