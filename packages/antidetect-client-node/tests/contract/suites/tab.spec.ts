// Tabs and popups on FakeSession and on the fake engine (tabs spec 3.3).

import { describe, expect, it } from "vitest";
import { AntidetectError, NoSuchTab, TimeoutError } from "../../../src/errors.ts";
import type { Session } from "../../../src/session.ts";
import { basePage, fakeOnly, rejection, withSession, type BackendSource } from "../backend.ts";
import { OTHER_URL, SEARCH, URL } from "../base_page.ts";

const OPENER_URL = "https://example.com/opener";
const POPUP_URL = "https://example.com/popup";
const POPUP_LINK = 'role=link[name="Open in new tab"]';
const SHORT_MS = 300;

async function defaults(session: Session): Promise<boolean[]> {
  return (await session.tabs()).map((tab) => tab.default);
}

async function firstTab(session: Session) {
  return (await session.tabs())[0]!;
}

export function tabSuite(backend: BackendSource): void {
  describe("tab", () => {
    it("[tab.a_fresh_profile_lists_one_default_tab] a fresh profile lists one default tab", () =>
      withSession(backend(), async (session) => {
        const tabs = await session.tabs();
        expect(tabs).toHaveLength(1);
        expect([tabs[0]!.active, tabs[0]!.default]).toEqual([true, true]);
        expect((await session.tab(tabs[0]!.id)).id).toBe(tabs[0]!.id);
      }));

    it("[tab.new_tab_loads_its_url_and_becomes_the_default] newTab loads its url and becomes the default", () =>
      withSession(backend(), async (session) => {
        const first = await firstTab(session);
        const tab = await session.newTab({ url: OTHER_URL });
        expect(await tab.url()).toBe(OTHER_URL);
        expect(tab.windowId).not.toBe(first.windowId);
        expect((await session.tabs()).map((t) => t.id)).toEqual([first.id, tab.id]);
        expect(await defaults(session)).toEqual([false, true]);
      }));

    it("[tab.session_calls_stay_on_the_session_tab_after_new_tab] session calls stay on the session tab after newTab", () =>
      withSession(backend(), async (session) => {
        const first = await firstTab(session);
        expect(session.tabId).toBe(first.id);
        await basePage(backend(), session, URL);
        const tab = await session.newTab({ url: OTHER_URL });
        await basePage(backend(), tab, OTHER_URL);
        expect(await defaults(session)).toEqual([false, true]);
        expect([await session.url(), await tab.url()]).toEqual([URL, OTHER_URL]);
        await session.locator(SEARCH).fill("session tab");
        expect(await first.locator(SEARCH).inputValue()).toBe("session tab");
        expect(await tab.locator(SEARCH).inputValue()).toBe("");
        expect(session.tabId).toBe(first.id);
      }));

    it("[tab.session_calls_raise_no_such_tab_after_the_session_tab_closes] session calls throw NoSuchTab after the session tab closes", () =>
      withSession(backend(), async (session) => {
        await session.newTab({ url: OTHER_URL });
        await (await session.tab(session.tabId)).close();
        const caught = await rejection(session.loadState());
        expect(caught).toBeInstanceOf(NoSuchTab);
        expect(caught.code).toBe("no_such_tab");
        expect(await session.tabs()).toHaveLength(1);
      }));

    it("[tab.a_background_tab_leaves_the_default] a background tab leaves the default", () =>
      withSession(backend(), async (session) => {
        const first = await firstTab(session);
        const tab = await session.newTab({ url: OTHER_URL, window: false });
        expect([tab.windowId, tab.active, tab.default]).toEqual([first.windowId, false, false]);
        expect(await defaults(session)).toEqual([true, false]);
      }));

    it("[tab.actions_on_a_tab_do_not_reach_the_first_tab] actions on a tab do not reach the first tab", () =>
      withSession(backend(), async (session) => {
        const first = await firstTab(session);
        await basePage(backend(), first, URL);
        const tab = await session.newTab({ url: OTHER_URL });
        await basePage(backend(), tab, OTHER_URL);
        await tab.locator(SEARCH).fill("second tab");
        expect(await tab.locator(SEARCH).inputValue()).toBe("second tab");
        expect(await first.locator(SEARCH).inputValue()).toBe("");
        await tab.navigate(`${URL}?moved`);
        expect([await first.url(), await tab.url()]).toEqual([URL, `${URL}?moved`]);
        expect((await tab.frames()).map((frame) => frame.url).slice(0, 1)).toEqual([`${URL}?moved`]);
      }));

    it("[tab.a_target_blank_click_inside_expect_popup_returns_the_new_tab] a target=_blank click inside expectPopup returns the new tab", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session, OPENER_URL);
        fakeOnly(backend(), session, (fake) => fake.addElement(POPUP_LINK, { text: "Open in new tab" }));
        const opener = await firstTab(session);
        const popup = await session.expectPopup(
          async () => {
            await session.locator(POPUP_LINK).click();
            fakeOnly(backend(), session, (fake) => fake.openPopup(POPUP_URL));
          },
          { timeoutMs: 5000 },
        );
        expect(popup.id).not.toBe(opener.id);
        expect(await popup.url()).toBe(POPUP_URL);
        expect(popup.windowId).toBe(opener.windowId);
        expect(await opener.url()).toBe(OPENER_URL);
        expect(await defaults(session)).toEqual([false, true]);
        expect([session.tabId, await session.url()]).toEqual([opener.id, OPENER_URL]);
      }));

    it("[tab.a_tab_waits_for_its_own_popup] a tab waits for its own popup", () =>
      withSession(backend(), async (session) => {
        const tab = await session.newTab();
        await basePage(backend(), tab, OPENER_URL);
        fakeOnly(backend(), tab, (fake) => fake.addElement(POPUP_LINK, { text: "Open in new tab" }));
        const popup = await tab.expectPopup(
          async () => {
            await tab.getByRole("link", { name: "Open in new tab" }).click();
            fakeOnly(backend(), tab, (fake) => fake.openPopup(POPUP_URL));
          },
          { timeoutMs: 5000 },
        );
        expect(await popup.url()).toBe(POPUP_URL);
        expect(popup.windowId).toBe(tab.windowId);
      }));

    it("[tab.expect_popup_raises_timeout_error_when_no_tab_opens] expectPopup throws TimeoutError when no tab opens", () =>
      withSession(backend(), async (session) => {
        const caught = await rejection(session.expectPopup(() => undefined, { timeoutMs: SHORT_MS }));
        expect(caught).toBeInstanceOf(TimeoutError);
        expect(caught.code).toBe("timeout");
      }));

    it("[tab.close_removes_the_tab] close removes the tab", () =>
      withSession(backend(), async (session) => {
        const tab = await session.newTab({ url: OTHER_URL });
        await tab.close();
        expect((await session.tabs()).map((t) => t.id)).not.toContain(tab.id);
        expect(await defaults(session)).toEqual([true]);
      }));

    it("[tab.the_last_tab_gives_last_tab] the last tab gives last_tab", () =>
      withSession(backend(), async (session) => {
        const only = await firstTab(session);
        const caught = await rejection(only.close());
        expect(caught).toBeInstanceOf(AntidetectError);
        expect(caught.code).toBe("last_tab");
        expect(caught).not.toBeInstanceOf(NoSuchTab);
        expect(await session.tabs()).toHaveLength(1);
      }));

    it("[tab.a_call_on_a_closed_tab_gives_no_such_tab] a call on a closed tab gives no_such_tab", () =>
      withSession(backend(), async (session) => {
        const tab = await session.newTab({ url: OTHER_URL });
        await tab.close();
        const navigating = await rejection(tab.navigate(URL));
        expect(navigating).toBeInstanceOf(NoSuchTab);
        expect(navigating.code).toBe("no_such_tab");
        expect(await rejection(tab.locator(SEARCH).count())).toBeInstanceOf(NoSuchTab);
        expect(await rejection(tab.close())).toBeInstanceOf(NoSuchTab);
        expect(await rejection(session.tab(tab.id))).toBeInstanceOf(NoSuchTab);
      }));
  });
}
