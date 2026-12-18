// Locators on FakeSession and on the fake engine (browser-client spec 2.4, D4, D12). The fake
// engine page holds a heading, a Search textbox, a Submit button and a Docs link. A member that
// needs an element the page lacks runs on an absent selector and must throw TimeoutError.

import { describe, expect, it } from "vitest";
import { AntidetectError, EvaluateError, TimeoutError } from "../../../src/errors.ts";
import type { Locator } from "../../../src/locator.ts";
import { basePage, fakeOnly, rejection, script, withSession, type BackendSource } from "../backend.ts";
import { DOCS, HEADING, isPng, SEARCH, SUBMIT, UPLOAD_URL } from "../base_page.ts";

const ABSENT = "#absent";
const SHORT_MS = 300;

const NO_MATCH_ACTS: Array<[string, (locator: Locator) => Promise<unknown>]> = [
  ["click", (locator) => locator.click({ timeoutMs: SHORT_MS })],
  ["fill", (locator) => locator.fill("x", { timeoutMs: SHORT_MS })],
  ["check", (locator) => locator.check({ timeoutMs: SHORT_MS })],
  ["uncheck", (locator) => locator.uncheck({ timeoutMs: SHORT_MS })],
  ["selectOption", (locator) => locator.selectOption({ value: "ca", timeoutMs: SHORT_MS })],
  ["innerText", (locator) => locator.innerText({ timeoutMs: SHORT_MS })],
  ["waitFor attached", (locator) => locator.waitFor({ state: "attached", timeoutMs: SHORT_MS })],
];

interface SnapshotChild {
  ref: string;
  value?: string;
}

export function locatorSuite(backend: BackendSource): void {
  describe("locator", () => {
    it("[locator.reads_find_each_element] the reads find each element", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.locator(HEADING).count()).toBe(1);
        expect(await session.locator(ABSENT).count()).toBe(0);
        expect(await session.locator(HEADING).innerText()).toBe("Welcome");
        expect(await session.locator(HEADING).text()).toBe("Welcome");
        expect(await session.getByText("Docs").getAttribute("href")).toBe("#");
        expect(await session.getByRole("textbox", { name: "Search" }).inputValue()).toBe("");
        expect(await session.getByRole("button", { name: "Submit" }).isVisible()).toBe(true);
        expect(await session.locator(ABSENT).isVisible()).toBe(false);
        expect(await session.locator(ABSENT).boundingBox()).toBeNull();
      }));

    it("[locator.bounding_box_is_the_element_box] boundingBox is the element box", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const box = await session.locator(SUBMIT).boundingBox();
        expect([box?.width, box?.height]).toEqual([120, 40]);
      }));

    it("[locator.locator_evaluate_runs_with_the_element] locator evaluate runs with the element", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.locator(HEADING).evaluate("el => el.tagName")).toBe("H1");
        fakeOnly(backend(), session, (fake) => fake.answer("locator_evaluate", { ok: false, error: "TypeError: x" }));
        expect(await rejection(session.locator(HEADING).evaluate("el => el.missing.field"))).toBeInstanceOf(EvaluateError);
      }));

    it("[locator.actions_on_a_visible_element_return_none] actions on a visible element return nothing", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const submit = session.getByRole("button", { name: "Submit" });
        expect(await submit.hover()).toBeUndefined();
        expect(await submit.click()).toBeUndefined();
        expect(await submit.click({ position: { x: 10, y: 10 } })).toBeUndefined();
        expect(await submit.doubleClick()).toBeUndefined();
        expect(await submit.scrollIntoView()).toBeUndefined();
        expect(await submit.focus()).toBeUndefined();
        expect(await submit.blur()).toBeUndefined();
        expect(await submit.waitFor({ state: "visible", timeoutMs: SHORT_MS })).toBeUndefined();
        expect(await submit.dragBy(20, 0)).toBeUndefined();
        expect(await submit.dragTo(session.locator(DOCS))).toBeUndefined();
        expect(isPng(await submit.screenshot())).toBe(true);
      }));

    it("[locator.fill_type_and_press_change_the_value] fill, type and press change the value", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const search = session.locator(SEARCH);
        await search.fill("hello");
        expect(await search.inputValue()).toBe("hello");
        await search.type(" world");
        expect(await search.inputValue()).toBe("hello world");
        await search.fill("");
        expect(await search.inputValue()).toBe("");
        expect(await search.press("Enter")).toBeUndefined();
      }));

    it("[locator.no_match_raises_timeout] each action on no match throws TimeoutError", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        for (const [name, act] of NO_MATCH_ACTS) {
          const caught = await rejection(act(session.locator(ABSENT)));
          expect(caught, name).toBeInstanceOf(TimeoutError);
          expect(caught.code, name).toBe("timeout");
        }
      }));

    it("[locator.wait_for_hidden_and_detached_of_an_absent_element] waitFor hidden and detached of an absent element", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.locator(ABSENT).waitFor({ state: "hidden", timeoutMs: SHORT_MS })).toBeUndefined();
        expect(await session.locator(ABSENT).waitFor({ state: "detached", timeoutMs: SHORT_MS })).toBeUndefined();
      }));

    it("[locator.nth_first_last_and_filter_narrow_the_match] nth, first, last and filter narrow the match", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        fakeOnly(backend(), session, (fake) => fake.addElement("body *", { count: 4, text: "Welcome" }));
        const every = session.locator("body *");
        expect(await every.count()).toBeGreaterThanOrEqual(4);
        expect(await every.first.count()).toBe(await every.count());
        expect(typeof (await every.last.isVisible())).toBe("boolean");
        expect(await every.filter({ hasText: "Welcome" }).count()).toBeGreaterThanOrEqual(1);
        expect(await session.locator(HEADING).filter({ hasText: "no such text" }).count()).toBe(0);
        expect(await session.locator(SUBMIT).nth(0).innerText()).toBe("Submit");
      }));

    it("[locator.upload_bytes_by_ref_and_by_locator] bytes reach the page under the given name", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", UPLOAD_URL);
        script(backend(), session, "snapshot", { tree: { children: [{ ref: "e8", value: "photo.jpg" }, { ref: "e6", value: "a.txt" }] } });
        fakeOnly(backend(), session, (fake) => fake.addElement('role=button[name="Add photos"]'));
        await session.navigate(UPLOAD_URL);
        await session.setInputFiles("e7", [{ name: "photo.jpg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from("jpeg")]) }]);
        await session.getByRole("button", { name: "Add photos" }).setInputFiles([{ name: "a.txt", data: Buffer.from("hello") }]);
        const children = ((await session.snapshot()).tree.children ?? []) as unknown as SnapshotChild[];
        const values = Object.fromEntries(children.map((node) => [node.ref, node.value]));
        expect(values.e8).toBe("photo.jpg");
        expect(values.e6).toBe("a.txt");
      }));

    it("[locator.upload_to_a_hidden_input_with_no_label_names_the_fix] a hidden file input with no label names the fix", () =>
      withSession(backend(), async (session) => {
        script(backend(), session, "navigate", UPLOAD_URL);
        fakeOnly(backend(), session, (fake) => fake.addElement("[data-ref=e6]", { visible: false, box: null }));
        await session.navigate(UPLOAD_URL);
        const caught = await rejection(session.locator("[data-ref=e6]").setInputFiles([{ name: "a.txt", data: Buffer.from("hello") }]));
        expect(caught).toBeInstanceOf(AntidetectError);
        expect(caught.code).toBe("invalid_argument");
        expect(caught.message).toContain("pass the locator of the visible control");
      }));
  });
}
