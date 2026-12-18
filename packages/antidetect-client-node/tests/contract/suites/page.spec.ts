// Page state, frames, input, cookies and dialogs on FakeSession and on the fake engine
// (browser-client spec 2.5 to 2.7, D5 to D8, D11).

import { describe, expect, it } from "vitest";
import { AntidetectError, NoHistory, NoSuchFrame, TimeoutError } from "../../../src/errors.ts";
import { NavigationResult } from "../../../src/results.ts";
import type { CookieInput } from "../../../src/types/results.ts";
import { basePage, fakeOnly, rejection, script, withSession, type BackendSource } from "../backend.ts";
import { HEADING, isPng, OTHER_URL, PNG_SIGNATURE, SEARCH, SUBMIT, TITLE, URL } from "../base_page.ts";

const SHORT_MS = 300;

export function pageSuite(backend: BackendSource): void {
  describe("page", () => {
    it("[page.navigate_returns_url_and_status] navigate returns the url and the status", () =>
      withSession(backend(), async (session) => {
        const result = await basePage(backend(), session);
        expect(result).toBeInstanceOf(NavigationResult);
        expect(String(result)).toBe(URL);
        expect([result.url, result.status]).toEqual([URL, 200]);
      }));

    it("[page.url_title_and_content] url, title and content", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.url()).toBe(URL);
        expect(await session.title()).toBe(TITLE);
        expect(await session.content()).toContain("Welcome");
      }));

    it("[page.load_state_counts_navigations] loadState counts navigations", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const before = await session.loadState();
        expect(before.url).toBe(URL);
        expect((await session.waitForLoadState({ state: "load", timeoutMs: SHORT_MS })).phase).toBe("load");
        const navigation = await session.expectNavigation(() => session.navigate(OTHER_URL), { timeoutMs: 5000 });
        expect(navigation.url).toBe(OTHER_URL);
        expect((await session.loadState()).navigationCount).toBe(before.navigationCount + 1);
      }));

    it("[page.wait_for_url] waitForUrl", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.waitForUrl("*/login", { timeoutMs: SHORT_MS })).toBe(URL);
        const caught = await rejection(session.waitForUrl("*/never-there", { timeoutMs: SHORT_MS }));
        expect(caught).toBeInstanceOf(TimeoutError);
        expect([caught.code, caught.status]).toEqual(["timeout", 408]);
      }));

    it("[page.wait_for_load_state_timeout_is_http_408] a load state wait timeout is HTTP 408", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const caught = await rejection(session.expectNavigation(() => undefined, { timeoutMs: SHORT_MS }));
        expect(caught).toBeInstanceOf(TimeoutError);
        expect([caught.code, caught.status]).toEqual(["timeout", 408]);
      }));

    it("[page.screenshot_clips_to_a_box_and_to_a_frame] screenshot clips to a box and to a frame", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        script(backend(), session, "screenshot", Buffer.concat([PNG_SIGNATURE, Buffer.from("clip")]));
        script(backend(), session, "screenshot", Buffer.concat([PNG_SIGNATURE, Buffer.from("frame")]));
        expect(isPng(await session.screenshot({ clip: { x: 0, y: 0, width: 50, height: 40 } }))).toBe(true);
        expect(isPng(await session.screenshot({ frame: (await session.frames())[0] }))).toBe(true);
      }));

    it("[page.wait_for_function_returns_the_truthy_value] waitForFunction returns the truthy value", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        script(backend(), session, "wait_for_function", { json: 7 });
        expect(await session.waitForFunction("(n) => n + document.title.length - 17", 7, { timeoutMs: 2000 })).toBe(7);
      }));

    it("[page.evaluate_takes_a_json_argument_and_a_frame] evaluate takes a JSON argument and a frame", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        script(backend(), session, "evaluate", 42);
        script(backend(), session, "evaluate", 2);
        expect(await session.evaluate("(a) => a.x * 2", { x: 21 })).toBe(42);
        const main = (await session.frames())[0]!;
        expect(main.isMain).toBe(true);
        expect(main.url).toBe(URL);
        expect(await main.evaluate("1 + 1")).toBe(2);
        expect(await session.evaluate("1 + 1", undefined, { frame: main.frameId })).toBe(2);
      }));

    it("[page.frames_list_the_main_frame_and_find_by_url] frames list the main frame and find by url", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const frames = await session.frames();
        expect(frames[0]?.parentId).toBeNull();
        expect((await session.frame({ url: "https://example.com/*" })).frameId).toBe(frames[0]?.frameId);
        expect(await rejection(session.frame({ url: "*hcaptcha.com*" }))).toBeInstanceOf(NoSuchFrame);
      }));

    it("[page.frame_events_follow_navigation] frame events follow the navigation", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const events = await session.frameEvents();
        expect(events.some((event) => event.kind === "committed" && event.url === URL)).toBe(true);
        const last = events.at(-1)!.seq;
        const later = await session.frameEvents({ since: last });
        expect(later.every((event) => event.seq > last)).toBe(true);
      }));

    it("[page.keyboard_and_mouse_return_none] keyboard and mouse return nothing", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.mouse.move(40, 80)).toBeUndefined();
        expect(await session.mouse.click(60, 140)).toBeUndefined();
        expect(await session.mouse.drag(20, 130, 120, 130)).toBeUndefined();
        await session.locator(HEADING).count();
        expect(await session.keyboard.press("Tab")).toBeUndefined();
      }));

    it("[page.history_goes_back_forward_and_reloads] history goes back, forward and reloads", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        await session.navigate(OTHER_URL);
        const back = await session.goBack();
        expect(back).toBeInstanceOf(NavigationResult);
        expect(back.url).toBe(URL);
        expect(await session.url()).toBe(URL);
        expect((await session.goForward({ wait: "domcontentloaded" })).url).toBe(OTHER_URL);
        expect((await session.reload()).url).toBe(OTHER_URL);
        const caught = await rejection(session.goForward());
        expect(caught).toBeInstanceOf(NoHistory);
        expect(caught.code).toBe("no_history");
      }));

    it("[page.phase_one_input_returns_none] the phase one input returns nothing", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.mouse.click(60, 140, { modifiers: ["Shift"] })).toBeUndefined();
        expect(await session.mouse.dblclick(60, 140, { modifiers: ["Control"] })).toBeUndefined();
        expect(await session.mouse.drag(20, 130, 120, 130, { via: [{ x: 70, y: 100 }, { x: 90, y: 135 }] })).toBeUndefined();
        expect(await session.keyboard.press("Shift+Tab")).toBeUndefined();
        expect(await session.keyboard.press("Tab", { modifiers: ["Shift"] })).toBeUndefined();
        expect(await session.locator(SUBMIT).click({ modifiers: ["Control"] })).toBeUndefined();
        expect(await session.locator(SUBMIT).hold(50)).toBeUndefined();
        expect(await session.locator(SEARCH).press("Control+a")).toBeUndefined();
      }));

    it("[page.keyboard_types_into_the_focused_field] the keyboard types into the focused field", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const search = session.locator(SEARCH);
        await search.focus();
        expect(await session.keyboard.type("abc")).toBeUndefined();
        if (!backend().scripted) expect(await search.inputValue()).toBe("abc");
      }));

    it("[page.cookies_round_trip] cookies round trip", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const cookie: CookieInput = { name: "stored", value: "jar-1", domain: ".example.com", path: "/", httpOnly: true, secure: true, sameSite: "Lax", expires: 4102444800 };
        const results = await session.addCookies([cookie]);
        expect(results).toHaveLength(1);
        expect(results[0]?.ok).toBe(true);
        const found = new Map((await session.getCookies({ urls: ["https://example.com/"] })).map((entry) => [entry.name, entry]));
        expect(found.get("stored")?.value).toBe("jar-1");
        expect(found.get("stored")?.httpOnly).toBe(true);
        expect(await session.clearCookies({ domain: "example.com", name: "stored" })).toBe(1);
        const names = (await session.getCookies({ urls: ["https://example.com/"] })).map((entry) => entry.name);
        expect(names).not.toContain("stored");
      }));

    it("[page.cookie_without_url_or_domain_is_refused] a cookie with no url and no domain is refused", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const caught = await rejection(session.addCookies([{ name: "x", value: "1" } as CookieInput]));
        expect(caught).toBeInstanceOf(AntidetectError);
        expect([caught.code, caught.status]).toEqual(["invalid_argument", 400]);
      }));

    it("[page.dialog_policy_and_history] the dialog policy and the dialog history", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        await session.setDialogPolicy({ action: "accept", promptText: "ok", delayMs: [800, 900] });
        fakeOnly(backend(), session, (fake) => fake.addDialog("Saved"));
        const dialogs = await session.dialogs();
        if (backend().scripted) expect(dialogs.map((dialog) => [dialog.message, dialog.outcome])).toEqual([["Saved", "accepted"]]);
        expect(await session.dialogs({ since: dialogs.at(-1)?.seq ?? 0 })).toEqual([]);
        expect(await rejection(session.setDialogPolicy({ action: "dismiss", delayMs: [900, 800] }))).toBeInstanceOf(TypeError);
        expect(await session.setDialogPolicy({ action: "show" })).toBeUndefined();
      }));

    it("[page.show_and_hide_move_a_running_profile] show and hide move a running profile", async () => {
      await withSession(backend(), async (session) => {
        const id = session.profileId;
        await basePage(backend(), session);
        const tabId = session.tabId;
        expect(await session.hide()).toEqual({ id, display: "hidden" });
        expect(await session.hide()).toEqual({ id, display: "hidden" });
        expect(await session.url()).toBe(URL);
        expect(await session.show()).toEqual({ id, display: "visible", restarted: false });
        expect(await session.show()).toEqual({ id, display: "visible", restarted: false });
        expect(await session.url()).toBe(URL);
        expect(session.tabId).toBe(tabId);
      });
    });

    it("[page.saved_profile_lifecycle] the saved profile lifecycle", async () => {
      const { client, deviceId } = backend();
      const profileId = await client.createProfile(deviceId, { name: "contract-lifecycle" });
      try {
        expect((await client.profiles()).map((summary) => summary.id)).toContain(profileId);
        await using session = await client.open(profileId);
        expect(session.ephemeral).toBe(false);
        expect((await session.navigate(URL)).url).toBe(URL);
      } finally {
        await client.deleteProfile(profileId);
      }
      expect((await client.profiles()).map((summary) => summary.id)).not.toContain(profileId);
    });
  });
}
