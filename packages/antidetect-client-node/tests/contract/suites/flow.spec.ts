// The flows of browser-client spec 1.4 on the /form and /frames fixtures, on FakeSession and the
// fake engine: a register form with a response check, a select, a hidden checkbox, a drag slider,
// a dialog, a navigation, a capture with worker sources and a cross-origin frame.

import { describe, expect, it } from "vitest";
import type { Session } from "../../../src/session.ts";
import { fakeOnly, withSession, type Backend, type BackendSource } from "../backend.ts";
import { isPng } from "../base_page.ts";
import {
  CHALLENGE_FRAME_URL,
  COUNTRY,
  DONE_URL,
  EMAIL,
  EMAIL_PLACEHOLDER,
  FAR_BUTTON,
  FORM_URL,
  FRAMES_URL,
  HUMAN,
  NEWS,
  NEXT_PAGE,
  REGISTER,
  SHOW_ALERT,
  SLIDER,
  TERMS,
  VERIFY,
  scriptFormPage,
  scriptFramesPage,
} from "../flow_pages.ts";

const ADDRESS = "new.user@example.com";

/** Open a session on the /form fixture, run body, and close the session. */
function onForm(backend: Backend, body: (form: Session) => Promise<void>): Promise<void> {
  return withSession(backend, async (session) => {
    fakeOnly(backend, session, scriptFormPage);
    await session.navigate(FORM_URL);
    await body(session);
  });
}

function onFrames(backend: Backend, body: (frames: Session) => Promise<void>): Promise<void> {
  return withSession(backend, async (session) => {
    fakeOnly(backend, session, scriptFramesPage);
    await session.navigate(FRAMES_URL);
    await body(session);
  });
}

export function flowSuite(backend: BackendSource): void {
  describe("flow", () => {
    it("[flow.register_form_with_a_response_check] a register form with a response check", () =>
      onForm(backend(), async (form) => {
        await form.locator(EMAIL).fill(ADDRESS);
        await form.locator(TERMS).check();
        await form.locator(COUNTRY).selectOption({ label: "Italy" });
        expect(await form.locator(EMAIL).inputValue()).toBe(ADDRESS);
        expect(await form.locator(TERMS).isChecked()).toBe(true);
        expect(await form.locator(COUNTRY).inputValue()).toBe("it");
        const response = await form.expectResponse("*/api/register", () => form.locator(REGISTER).click(), { method: "POST", timeoutMs: 5000 });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, user: { email: ADDRESS, country: "it" } });
        const request = response.request;
        expect(request.postDataJson()).toEqual({ email: ADDRESS, country: "it", agree: true });
        expect(request.headers["x-csrf-token"]).toBe("fake-csrf-token");
        expect(request.headers["x-requested-with"]).toBe("XMLHttpRequest");
      }));

    it("[flow.hidden_checkbox_checks_through_its_label] a hidden checkbox checks through its label", () =>
      onForm(backend(), async (form) => {
        await form.locator(NEWS).check();
        expect(await form.locator(NEWS).isChecked()).toBe(true);
        await form.locator(NEWS).uncheck();
        expect(await form.locator(NEWS).isChecked()).toBe(false);
      }));

    it("[flow.label_placeholder_and_exact_selectors] label, placeholder and exact selectors", () =>
      onForm(backend(), async (form) => {
        const email = form.getByPlaceholder(EMAIL_PLACEHOLDER);
        await email.fill(ADDRESS);
        expect(await email.inputValue()).toBe(ADDRESS);
        if (!backend().scripted) expect(await form.getByLabel("Email").inputValue()).toBe(ADDRESS);
        expect(await form.getByLabel("Email", { exact: true }).count()).toBe(1);
        expect(await form.getByRole("button", { name: "Register", exact: true }).count()).toBe(1);
        expect(await form.getByText("Next page", { exact: true }).count()).toBe(1);
      }));

    it("[flow.far_button_scrolls_into_view] a far button scrolls into view", () =>
      onForm(backend(), async (form) => {
        await form.locator(FAR_BUTTON).scrollIntoView();
        expect(await form.locator(FAR_BUTTON).boundingBox()).not.toBeNull();
        expect(await form.locator(FAR_BUTTON).click()).toBeUndefined();
      }));

    it("[flow.drag_slider] drag a slider", () =>
      onForm(backend(), async (form) => {
        await form.locator(SLIDER).dragBy(140, 0);
        expect(Math.trunc(Number((await form.locator(SLIDER).getAttribute("aria-valuenow")) ?? "0"))).toBeGreaterThan(80);
      }));

    it("[flow.dialog_is_answered_and_recorded] a dialog is answered and recorded", () =>
      onForm(backend(), async (form) => {
        await form.setDialogPolicy({ action: "accept", delayMs: [0, 0] });
        await form.locator(SHOW_ALERT).click();
        fakeOnly(backend(), form, (fake) => fake.addDialog("Saved as draft"));
        const dialogs = await form.dialogs();
        expect(dialogs.map((dialog) => [dialog.type, dialog.message, dialog.outcome])).toEqual([["alert", "Saved as draft", "accepted"]]);
      }));

    it("[flow.link_click_navigates] a link click navigates", () =>
      onForm(backend(), async (form) => {
        const navigation = await form.expectNavigation(() => form.locator(NEXT_PAGE).click(), { timeoutMs: 5000 });
        expect(navigation.url).toBe(DONE_URL);
        expect(await form.url()).toBe(DONE_URL);
      }));

    it("[flow.capture_holds_bodies_and_sources] a capture holds bodies and sources", () =>
      onForm(backend(), async (form) => {
        const capture = await form.capture({ urls: ["https://example.com/*"] });
        let requests;
        try {
          await form.navigate(FORM_URL);
          requests = new Map((await capture.requests()).map((request) => [request.url, request]));
        } finally {
          await capture.stop();
        }
        const config = requests.get("https://example.com/api/config");
        expect(await config?.response?.json()).toEqual({ feature: "register", version: 3 });
        if (!backend().scripted) {
          const sources = new Set([...requests.values()].map((request) => request.source));
          for (const source of ["navigation", "document", "dedicatedWorker", "serviceWorker"]) expect(sources).toContain(source);
        }
      }));

    it("[flow.cross_origin_captcha_frame] a cross-origin captcha frame", () =>
      onFrames(backend(), async (frames) => {
        const frame = await frames.frame({ url: "*sitekey=*" });
        expect(frame.url).toBe(CHALLENGE_FRAME_URL);
        expect(frame.isOopif).toBe(true);
        expect(frame.visible).toBe(true);
        expect(frame.box?.y).toBeGreaterThanOrEqual(216);
        expect(await frame.evaluate("location.href")).toBe(CHALLENGE_FRAME_URL);
        expect(isPng(await frame.screenshot())).toBe(true);
        expect(await frame.content()).toContain("Select all images");
        await frame.getByLabel("I am human").check();
        expect(await frame.locator(HUMAN).isChecked()).toBe(true);
        expect(await frame.getByRole("button", { name: "Verify" }).count()).toBe(1);
        const response = await frames.expectResponse("*/api/verify", () => frame.locator(VERIFY).click(), { method: "POST", timeoutMs: 5000 });
        expect(await response.json()).toEqual({ pass: true });
        expect(response.request.frameId).toBe(frame.frameId);
        const inner = await frames.frame({ name: "inner" });
        expect(inner.visible).toBe(false);
        expect((await frames.frameEvents()).some((event) => event.frameId === frame.frameId)).toBe(true);
      }));
  });
}
