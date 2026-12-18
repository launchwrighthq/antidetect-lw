// The 0.1.0 session members on FakeSession and on a real Session on the fake engine (python-client
// spec D6, D7). A fake-backend test scripts what the fake engine answers, so both backends agree.
// A runner in tests/contract registers this suite once per backend.

import { describe, expect, it } from "vitest";
import { NoSuchRef, NotLaunched, OutOfViewport } from "../../../src/errors.ts";
import type { Session } from "../../../src/session.ts";
import { challengePage, rejection, script, withSession, type BackendSource } from "../backend.ts";
import { isPng } from "../base_page.ts";
import { CHALLENGE_TOKEN, QUOTED_SELECTOR, TOKEN_INPUT, WIDGET_CENTER } from "../challenge_page.ts";

const URL = "https://example.com/login";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const SNAPSHOT = {
  url: URL,
  title: "example.com/login",
  tree: { ref: "root", role: "document", name: "example.com/login", children: [] },
  elements: [{ ref: "e2", role: "textbox", name: "Search", focusable: true, editable: true, box: { x: 16, y: 64, width: 320, height: 40 } }],
};

export function coreSuite(backend: BackendSource): void {
  describe("core", () => {
    it("[core.navigate_returns_the_url] navigate returns the url", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        expect((await session.navigate(URL)).url).toBe(URL);
      }));

    it("[core.snapshot_lists_elements_with_refs] snapshot lists elements with refs", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        script(backend(), session, "snapshot", SNAPSHOT);
        await session.navigate(URL);
        const snapshot = await session.snapshot();
        expect(snapshot.title).toBe("example.com/login");
        expect(snapshot.elements.every((element) => typeof element.ref === "string")).toBe(true);
      }));

    it("[core.screenshot_returns_png_bytes] screenshot returns PNG bytes", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        script(backend(), session, "screenshot", PNG);
        await session.navigate(URL);
        expect(isPng(await session.screenshot())).toBe(true);
      }));

    it("[core.input_actions_return_none] input actions return nothing", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        await session.navigate(URL);
        expect(await session.click("e3")).toBeUndefined();
        expect(await session.doubleClick("e3")).toBeUndefined();
        expect(await session.hover("e4")).toBeUndefined();
        expect(await session.type("e2", "hello")).toBeUndefined();
        expect(await session.pressKey("e2", "Enter")).toBeUndefined();
        expect(await session.scroll(0, 120)).toBeUndefined();
        expect(await session.mouseMove(40, 80)).toBeUndefined();
        expect(await session.clickAt(60, 140)).toBeUndefined();
        expect(await session.waitFor({ text: "Welcome", timeoutMs: 2000 })).toBeUndefined();
      }));

    it("[core.unknown_ref_raises_no_such_ref] an unknown ref throws NoSuchRef", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        script(backend(), session, "click", new NoSuchRef("no_such_ref", "no element e999", 422));
        script(backend(), session, "screenshot", new NoSuchRef("no_such_ref", "no element e999", 422));
        await session.navigate(URL);
        expect(await rejection(session.click("e999"))).toBeInstanceOf(NoSuchRef);
        expect(await rejection(session.screenshot({ ref: "e999" }))).toBeInstanceOf(NoSuchRef);
      }));

    it("[core.click_at_outside_the_viewport_raises] clickAt outside the viewport throws", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        script(backend(), session, "click_at", new OutOfViewport("out_of_viewport", "outside", 422));
        await session.navigate(URL);
        expect(await rejection(session.clickAt(100000, 100000))).toBeInstanceOf(OutOfViewport);
      }));

    it("[core.evaluate_returns_the_json_value] evaluate returns the JSON value", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        script(backend(), session, "evaluate", null);
        await session.navigate(URL);
        expect(await session.evaluate("void 0")).toBeNull();
      }));

    it("[core.reads_return_lists] the reads return lists", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", URL);
        script(backend(), session, "read_console", [{ level: "info", text: "navigated" }]);
        script(backend(), session, "read_network", [{ requestId: "req-1", url: URL }]);
        script(backend(), session, "get_cookies", []);
        await session.navigate(URL);
        expect(Array.isArray(await session.readConsole())).toBe(true);
        expect((await session.readNetwork()).some((request) => request.url === URL)).toBe(true);
        expect(Array.isArray(await session.getCookies())).toBe(true);
      }));

    it("[core.closed_session_refuses_calls] a closed session refuses calls", () =>
      withSession(backend(), async (session) => {
        await session.close();
        await session.close();
        expect(await rejection(session.click("e3"))).toBeInstanceOf(NotLaunched);
      }));

    it("[core.context_manager_closes_the_session] await using closes the session", async () => {
      let kept: Session | null = null;
      {
        await using session = await backend().open();
        kept = session;
        script(backend(), session, "navigate", URL);
        await session.navigate(URL);
      }
      expect(await rejection(kept!.navigate(URL))).toBeInstanceOf(NotLaunched);
    });

    it("[core.input_value_reads_a_hidden_input] inputValue reads a hidden input", () =>
      withSession(backend(), async (session) => {
        await challengePage(backend(), session);
        expect(await session.inputValue(TOKEN_INPUT)).toBe("");
        expect(await session.inputValue("#absent")).toBeNull();
      }));

    it("[core.count_survives_a_quote_in_the_selector] count survives a quote in the selector", () =>
      withSession(backend(), async (session) => {
        await challengePage(backend(), session);
        expect(await session.count(QUOTED_SELECTOR)).toBe(1);
        expect(await session.count("#absent")).toBe(0);
      }));

    it("[core.inner_text_reads_the_body] innerText reads the body", () =>
      withSession(backend(), async (session) => {
        await challengePage(backend(), session);
        expect(await session.innerText()).toContain("Welcome");
      }));

    it("[core.click_at_on_the_widget_fills_the_token] clickAt on the widget fills the token", () =>
      withSession(backend(), async (session) => {
        await challengePage(backend(), session);
        expect(await session.inputValue(TOKEN_INPUT)).toBe("");
        await session.mouseMove(...WIDGET_CENTER);
        await session.clickAt(...WIDGET_CENTER);
        script(backend(), session, "input_value", CHALLENGE_TOKEN);
        expect(await session.inputValue(TOKEN_INPUT)).toBe(CHALLENGE_TOKEN);
      }));
  });
}
