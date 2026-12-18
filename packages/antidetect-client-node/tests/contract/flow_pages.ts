// The /form and /frames fixtures of the fake engine (engine/fake-engine/src/formFixture.ts and
// frameFixture.ts), and the same pages scripted on a FakeSession. The fake copy holds the state
// each flow test reads after its actions.

import type { FakeScriptedPage } from "../../src/fake_scripted_page.ts";
import { PNG_SIGNATURE } from "./base_page.ts";

export const FORM_URL = "https://example.com/form";
export const DONE_URL = "https://example.com/done";
export const FRAMES_URL = "https://example.com/frames";
export const CHALLENGE_FRAME_URL = "https://challenge.example.net/frame?sitekey=fake-sitekey-123";
export const EMAIL = "label=Email";
export const EMAIL_PLACEHOLDER = "you@example.com";
export const TERMS = "label=I agree to the terms";
export const NEWS = "label=Send me news";
export const COUNTRY = "label=Country";
export const SLIDER = 'role=slider[name="Slide to verify"]';
export const REGISTER = 'role=button[name="Register"]';
export const SHOW_ALERT = 'role=button[name="Show alert"]';
export const NEXT_PAGE = 'role=link[name="Next page"]';
export const FAR_BUTTON = 'role=button[name="Far button"]';
export const HUMAN = "label=I am human";
export const VERIFY = 'role=button[name="Verify"]';
export const CHALLENGE_FRAME = "f2";
export const INNER_FRAME = "f3";

export function scriptFormPage(fake: FakeScriptedPage): void {
  fake.page({ url: FORM_URL, title: "example.com/form" });
  fake.addElement(EMAIL, { value: "", attributes: { placeholder: EMAIL_PLACEHOLDER } });
  fake.addElement(`placeholder=${EMAIL_PLACEHOLDER}`, { value: "" });
  fake.addElement('label="Email"');
  fake.addElement('role=button[name="Register" s]');
  fake.addElement('text="Next page"');
  fake.addElement(TERMS, { checked: false });
  fake.addElement(NEWS, { checked: false });
  fake.addElement(COUNTRY, { value: "ca", options: [["ca", "Canada"], ["it", "Italy"], ["de", "Germany"]] });
  fake.addElement(SLIDER, { attributes: { "aria-valuenow": "95" } });
  fake.addElement(REGISTER, { text: "Register" });
  fake.addElement(SHOW_ALERT, { text: "Show alert" });
  fake.addElement(NEXT_PAGE, { text: "Next page" });
  fake.addElement(FAR_BUTTON, { box: { x: 16, y: 1600, width: 140, height: 40 } });
  fake.addResponse("https://example.com/api/register", {
    method: "POST",
    requestHeaders: { "content-type": "application/json", "x-requested-with": "XMLHttpRequest", "x-csrf-token": "fake-csrf-token" },
    requestBody: { email: "new.user@example.com", country: "it", agree: true },
    body: { ok: true, user: { email: "new.user@example.com", country: "it" } },
  });
  fake.addResponse("https://example.com/api/config", { body: { feature: "register", version: 3 } });
  fake.addNavigation(DONE_URL);
}

export function scriptFramesPage(fake: FakeScriptedPage): void {
  fake.page({ url: FRAMES_URL, title: "example.com/frames" });
  fake.addFrame(CHALLENGE_FRAME_URL, {
    name: "challenge-frame",
    frameId: CHALLENGE_FRAME,
    box: { x: 16, y: 216, width: 304, height: 82 },
    html: "<html><body><h1>Select all images</h1></body></html>",
  });
  fake.addFrame("https://example.com/frames/inner", { name: "inner", frameId: INNER_FRAME, visible: false, isOopif: false });
  fake.addElement(HUMAN, { frame: CHALLENGE_FRAME, checked: false });
  fake.addElement(VERIFY, { frame: CHALLENGE_FRAME, text: "Verify" });
  fake.addResponse("https://challenge.example.net/api/verify", { method: "POST", body: { pass: true }, frame: CHALLENGE_FRAME });
  fake.answer("evaluate", CHALLENGE_FRAME_URL);
  fake.answer("screenshot", Buffer.concat([PNG_SIGNATURE, Buffer.from("frame")]));
}
