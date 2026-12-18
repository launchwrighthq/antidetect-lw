// The four elements the fake engine builds on every page (contracts/src/engine-ipc.md).
// scriptBasePage gives a FakeSession or a FakeTab the same page, so one test reads both backends.

import type { FakeScriptedPage } from "../../src/fake_scripted_page.ts";

export const URL = "https://example.com/login";
export const TITLE = "example.com/login";
export const OTHER_URL = "https://example.com/inbox";
export const UPLOAD_URL = "https://example.com/upload";
export const HEADING = "h1";
export const SUBMIT = 'role=button[name="Submit"]';
export const SEARCH = 'role=textbox[name="Search"]';
export const DOCS = "text=Docs";
export const SUBMIT_BOX = { x: 16, y: 120, width: 120, height: 40 };
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function scriptBasePage(fake: FakeScriptedPage, url: string = URL, title: string = TITLE): void {
  fake.page({ text: "Welcome Submit Docs", url, title, html: "<html><head></head><body><h1>Welcome</h1></body></html>" });
  fake.addElement(HEADING, { text: "Welcome", box: { x: 16, y: 16, width: 320, height: 32 }, evaluate: "H1" });
  fake.addElement(SUBMIT, { text: "Submit", box: SUBMIT_BOX });
  fake.addElement(SEARCH, { value: "", box: { x: 16, y: 64, width: 320, height: 40 } });
  fake.addElement(DOCS, { text: "Docs", attributes: { href: "#" }, box: { x: 16, y: 176, width: 80, height: 24 } });
}

export function isPng(bytes: Buffer): boolean {
  return bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}
