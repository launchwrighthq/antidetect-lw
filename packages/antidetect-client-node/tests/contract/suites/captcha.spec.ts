// captchaState and solveCaptcha on FakeSession and on the fake engine (captcha-solvers R4). The
// base page of the fake engine holds no captcha, so both backends answer an empty state and a run
// with outcome gone and kind null.

import { describe, expect, it } from "vitest";
import { basePage, fakeOnly, withSession, type BackendSource } from "../backend.ts";

const SHORT_MS = 5000;

export function captchaSuite(backend: BackendSource): void {
  describe("captcha", () => {
    it("[captcha.captcha_state_of_a_page_with_no_captcha_is_empty] captchaState of a page with no captcha is empty", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        expect(await session.captchaState()).toEqual([]);
      }));

    it("[captcha.solve_captcha_with_no_captcha_answers_gone] solveCaptcha with no captcha answers gone", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const result = await session.solveCaptcha({ timeoutMs: SHORT_MS });
        expect([result.outcome, result.kind, result.solverId, result.mode]).toEqual(["gone", null, null, null]);
        expect(result.attempts).toBe(0);
      }));

    it("[captcha.a_tab_reads_its_own_captchas] a tab reads its own captchas", () =>
      withSession(backend(), async (session) => {
        await basePage(backend(), session);
        const tab = await session.newTab({ url: "https://example.com/login" });
        fakeOnly(backend(), tab, (fake) => fake.page({ text: "Welcome", url: "https://example.com/login" }));
        expect(await tab.captchaState()).toEqual([]);
      }));
  });
}
