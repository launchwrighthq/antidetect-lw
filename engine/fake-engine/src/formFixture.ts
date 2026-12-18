// The /form fixture: a register form of a typical sign-up page
// (browser-client spec 1.4). It has labelled inputs, two checkboxes (one with a
// hidden box), a select, a drag slider, dialog buttons, a link that navigates,
// a button in an open shadow root, a button below the fold and a hidden input.
// Register posts JSON after 20 ms; without the terms box it answers 400.

import type { Box } from "@antidetect/contracts";
import { getRequest, jsonResponse, postJson, resolveUrl, textResponse } from "./fixtureRequests.ts";
import type { DocumentModel, PageElement } from "./pageModel.ts";
import type { RequestSpec } from "./traffic.ts";

export const REGISTER_LATENCY_MS = 20;

function box(x: number, y: number, width: number, height: number): Box {
  return { x, y, width, height };
}

function plain(ref: string, role: string, name: string, at: Box): PageElement {
  return { ref, role, name, box: at, focusable: role !== "heading", editable: false, value: "" };
}

function field(ref: string, name: string, inputType: "email" | "password", placeholder: string, y: number): PageElement {
  return {
    ...plain(ref, "textbox", name, box(16, y + 24, 320, 40)),
    editable: true,
    inputType,
    placeholder,
    label: { text: name, box: box(16, y, 320, 20) },
  };
}

function checkbox(ref: string, name: string, at: Box, label: Box): PageElement {
  return { ...plain(ref, "checkbox", name, at), checked: false, label: { text: name, box: label } };
}

// A tab from newTab prefixes each ref with its id and a colon (pageFixtures.ts).
function elementOf(doc: DocumentModel, ref: string): PageElement | undefined {
  return doc.elements.find((element) => element.ref === ref || element.ref.endsWith(`:${ref}`));
}

function registerRequest(doc: DocumentModel): RequestSpec {
  const country = elementOf(doc, "e9");
  const agree = elementOf(doc, "e7")?.checked === true;
  const payload = {
    email: elementOf(doc, "e5")?.value ?? "",
    country: country?.options?.[country.selectedIndex ?? 0]?.value ?? "",
    agree,
  };
  const url = new URL(doc.url);
  const session = {
    name: "session",
    value: `session-${payload.email || "anonymous"}`,
    domain: url.hostname,
    path: "/",
    expires: -1,
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "Lax" as const,
  };
  const response = agree
    ? jsonResponse(200, { ok: true, user: { email: payload.email, country: payload.country } }, [session])
    : jsonResponse(400, { ok: false, error: "terms_not_accepted" });
  const headers = [
    { name: "x-requested-with", value: "XMLHttpRequest" },
    { name: "x-csrf-token", value: "fake-csrf-token" },
  ];
  return { ...postJson(resolveUrl(doc.url, "/api/register"), payload, headers, response), latencyMs: REGISTER_LATENCY_MS };
}

export function formElements(): PageElement[] {
  return [
    field("e5", "Email", "email", "you@example.com", 216),
    field("e6", "Password", "password", "Password", 288),
    checkbox("e7", "I agree to the terms", box(16, 372, 20, 20), box(44, 372, 260, 20)),
    checkbox("e8", "Send me news", box(16, 412, 0, 0), box(44, 404, 200, 24)),
    {
      ...plain("e9", "combobox", "Country", box(16, 460, 200, 36)),
      label: { text: "Country", box: box(16, 436, 320, 20) },
      options: [
        { value: "ca", label: "Canada" },
        { value: "it", label: "Italy" },
        { value: "de", label: "Germany" },
      ],
      selectedIndex: 0,
    },
    { ...plain("e10", "slider", "Slide to verify", box(16, 512, 300, 40)), value: "0" },
    { ...plain("e11", "button", "Register", box(16, 568, 120, 40)), action: { kind: "request", build: registerRequest } },
    { ...plain("e12", "button", "Show alert", box(152, 568, 120, 40)), action: { kind: "dialog", type: "alert", message: "Saved as draft" } },
    {
      ...plain("e13", "button", "Ask name", box(16, 624, 120, 40)),
      action: { kind: "dialog", type: "prompt", message: "Your name?", defaultPrompt: "guest" },
    },
    { ...plain("e14", "link", "Next page", box(152, 632, 100, 24)), action: { kind: "navigate", url: "/done" } },
    { ...plain("e15", "button", "Shadow action", box(16, 680, 140, 40)), inShadow: true },
    plain("e16", "button", "Far button", box(16, 1600, 140, 40)),
    { ...plain("e17", "textbox", "Hidden note", box(0, 0, 0, 0)), editable: true, hidden: true },
  ];
}

// A fetch, a script, a dedicated worker fetch, a service worker fetch and an
// image whose host does not resolve.
export function formLoadRequests(url: string): RequestSpec[] {
  return [
    getRequest(resolveUrl(url, "/api/config"), "fetch", "document", jsonResponse(200, { feature: "register", version: 3 })),
    getRequest(resolveUrl(url, "/assets/app.js"), "script", "document", textResponse("text/javascript", "window.appReady = true;")),
    getRequest(resolveUrl(url, "/api/worker-ping"), "fetch", "dedicatedWorker", jsonResponse(200, { pong: true })),
    getRequest(resolveUrl(url, "/sw/sync"), "fetch", "serviceWorker", jsonResponse(200, { synced: 0 })),
    getRequest("https://tracker.invalid/pixel.gif", "image", "document", { netError: "ERR_NAME_NOT_RESOLVED" }),
  ];
}
