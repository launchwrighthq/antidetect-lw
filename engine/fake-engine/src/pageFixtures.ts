// buildPage: the deterministic page for a URL. Every page has the four base
// elements with stable refs, so an agent can snapshot, then act on a ref, and
// the ref still points at the same element. The path adds a fixture:
//   /upload     file inputs with openers, a file picker button, two drop zones
//   /challenge  a Turnstile-like widget; a click fills its hidden input. A
//               visible frame on challenges.cloudflare.com sits below it, and
//               a click in that frame fills the same input.
//   /bare       the heading e1 alone, with no field, button or link
//   /form       formFixture.ts
//   /frames     frameFixture.ts
//   /big        a 20 MiB response, for the capture caps
//   /opener     a target=_blank link that opens /popup in a new tab
//   /download   a link and a button that each start a download of a fixture file
//   /long       a page three viewports tall, with a button at its foot and
//               one past the right edge, which the wheel never reaches
//   /states     one control per snapshot state (snapshot-element-states spec 2.4)
//   /warmup/*   warmupFixture.ts

import type { Box, FrameId } from "@antidetect/contracts";
import { formElements, formLoadRequests } from "./formFixture.ts";
import { frameDocument, frameOwners, frameSlots, turnstileSlot, type FrameSlot } from "./frameFixture.ts";
import { DOWNLOAD_ORDER_PATH, DOWNLOAD_REPORT_PATH, getRequest, resolveUrl, textResponse } from "./fixtureRequests.ts";
import type { PageElement, PageModel } from "./pageModel.ts";
import type { RequestSpec } from "./traffic.ts";
import { warmupPage } from "./warmupFixture.ts";

export const BIG_BODY_BYTES = 20 * 1024 * 1024;

export interface BuildOptions {
  mainFrameId?: FrameId;
  nextFrameId?: () => FrameId;
  viewport?: { width: number; height: number };
  // Prefixes the refs of the main document, so a ref of one tab never
  // resolves on another. Child frame refs carry their unique frame id already.
  refPrefix?: string;
}

export function titleForUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.host}${path}`.replace(/\/$/, "") || parsed.host || url;
  } catch {
    return url;
  }
}

export function pathStartsWith(url: string, prefix: string): boolean {
  try {
    return new URL(url).pathname.startsWith(prefix);
  } catch {
    return false;
  }
}

function counter(start: number): () => FrameId {
  let next = start;
  return () => `f${next++}`;
}

function baseElements(): PageElement[] {
  return [
    { ref: "e1", role: "heading", name: "Welcome", box: { x: 16, y: 16, width: 320, height: 32 }, focusable: false, editable: false, value: "" },
    { ref: "e2", role: "textbox", name: "Search", box: { x: 16, y: 64, width: 320, height: 40 }, focusable: true, editable: true, value: "" },
    { ref: "e3", role: "button", name: "Submit", box: { x: 16, y: 120, width: 120, height: 40 }, focusable: true, editable: false, value: "" },
    { ref: "e4", role: "link", name: "Docs", box: { x: 16, y: 176, width: 80, height: 24 }, focusable: true, editable: false, value: "" },
  ];
}

function challengeElement(): PageElement {
  return {
    ref: "e5", role: "group", name: "Verify you are human", box: { x: 16, y: 216, width: 300, height: 65 },
    focusable: false, editable: false, value: "", challenge: { title: "Cloudflare's challenge", solved: false },
  };
}

function turnstileOwner(slot: FrameSlot): PageElement {
  return {
    ref: "e6", role: "iframe", name: "Turnstile", box: { x: 16, y: 296, width: 300, height: 65 },
    focusable: false, editable: false, value: "", frame: { id: slot.id, name: slot.name, src: slot.src },
  };
}

// The checkbox of the Turnstile frame shares the challenge state of the widget.
function turnstileCheckbox(slot: FrameSlot, widget: PageElement): PageElement {
  return {
    ref: `${slot.id}n1`, role: "checkbox", name: "Verify you are human", box: { x: 0, y: 0, width: 300, height: 65 },
    focusable: false, editable: false, value: "", ...(widget.challenge ? { challenge: widget.challenge } : {}),
  };
}

function button(ref: string, name: string, box: Box): PageElement {
  return { ref, role: "button", name, box, focusable: true, editable: false, value: "" };
}

// e5 opens the hidden multiple input e6, e7 opens the single input e8, e9 calls
// showOpenFilePicker with multiple true, e10 accepts a drop and e11 refuses it.
function uploadElements(): PageElement[] {
  return [
    { ...button("e5", "Add photos", { x: 16, y: 216, width: 120, height: 40 }), opens: "e6" },
    {
      ...button("e6", "Photos", { x: 0, y: 0, width: 0, height: 0 }),
      chooser: { api: "input", multiple: true, files: [] },
    },
    { ...button("e7", "Add avatar", { x: 16, y: 272, width: 120, height: 40 }), opens: "e8" },
    {
      ...button("e8", "Avatar", { x: 152, y: 272, width: 120, height: 40 }),
      chooser: { api: "input", multiple: false, files: [] },
    },
    {
      ...button("e9", "Pick files", { x: 16, y: 328, width: 120, height: 40 }),
      chooser: { api: "picker", multiple: true, files: [] },
    },
    {
      ref: "e10", role: "group", name: "Drop files here", box: { x: 16, y: 384, width: 320, height: 120 },
      focusable: false, editable: false, value: "", dropZone: { accepts: true, files: [] },
    },
    {
      ref: "e11", role: "group", name: "Read-only area", box: { x: 16, y: 520, width: 320, height: 120 },
      focusable: false, editable: false, value: "", dropZone: { accepts: false, files: [] },
    },
  ];
}

function popupLink(): PageElement {
  return {
    ref: "e5", role: "link", name: "Open in new tab", box: { x: 16, y: 216, width: 160, height: 24 },
    focusable: true, editable: false, value: "", action: { kind: "popup", url: "/popup" },
  };
}

// e5 is a link and e6 a button. A click on either starts a download of a
// fixture file. The engine diverts the navigation to the download subsystem.
function downloadElements(): PageElement[] {
  return [
    {
      ref: "e5", role: "link", name: "Download order", box: { x: 16, y: 216, width: 160, height: 24 },
      focusable: true, editable: false, value: "", action: { kind: "navigate", url: DOWNLOAD_ORDER_PATH },
    },
    { ...button("e6", "Download report", { x: 16, y: 256, width: 160, height: 40 }), action: { kind: "navigate", url: DOWNLOAD_REPORT_PATH } },
  ];
}

function longPageElements(): PageElement[] {
  return [
    button("e5", "Far button", { x: 16, y: 2400, width: 120, height: 40 }),
    button("e6", "Off to the side", { x: 2600, y: 120, width: 120, height: 40 }),
  ];
}

// e5 to e7 are a checked, an unchecked and an indeterminate box, e8 a toggle
// button, e9 a disabled button, e10 and e11 an expanded and a collapsed
// disclosure, e12 and e13 a selected and an unselected tab.
function stateElements(): PageElement[] {
  const row = (ref: string, role: string, name: string, index: number, state: Partial<PageElement>): PageElement => ({
    ...button(ref, name, { x: 16, y: 216 + 48 * index, width: 160, height: 32 }),
    role,
    ...state,
  });
  return [
    row("e5", "checkbox", "Remember me", 0, { checked: true }),
    row("e6", "checkbox", "Subscribe", 1, { checked: false }),
    row("e7", "checkbox", "Select all", 2, { checked: "mixed" }),
    row("e8", "button", "Bold", 3, { pressed: false }),
    row("e9", "button", "Delete", 4, { disabled: true, focusable: false }),
    row("e10", "button", "Details", 5, { expanded: true }),
    row("e11", "button", "More options", 6, { expanded: false }),
    row("e12", "tab", "General", 7, { selected: true }),
    row("e13", "tab", "Advanced", 8, { selected: false }),
  ];
}

function bigLoadRequests(url: string): RequestSpec[] {
  return [getRequest(resolveUrl(url, "/api/big"), "fetch", "document", textResponse("text/plain", Buffer.alloc(BIG_BODY_BYTES, "x")))];
}

export function buildPage(url: string, options: BuildOptions = {}): PageModel {
  const frameId = options.mainFrameId ?? "f1";
  const page: PageModel = {
    frameId,
    url,
    title: titleForUrl(url),
    elements: baseElements(),
    loadRequests: [],
    frames: [],
    viewport: options.viewport ?? { width: 1920, height: 1040 },
    scrollY: 0,
    activeFrameId: frameId,
  };
  if (pathStartsWith(url, "/upload")) page.elements.push(...uploadElements());
  if (pathStartsWith(url, "/bare")) page.elements = page.elements.filter((element) => element.ref === "e1");
  if (pathStartsWith(url, "/challenge")) {
    const slot = turnstileSlot(options.nextFrameId ?? counter(2));
    const widget = challengeElement();
    const frame = frameDocument(slot, frameId, slot.src, "load");
    frame.elements = [turnstileCheckbox(slot, widget)];
    page.elements.push(widget, turnstileOwner(slot));
    page.frames = [frame];
  }
  if (pathStartsWith(url, "/form")) {
    page.elements.push(...formElements());
    page.loadRequests.push(...formLoadRequests(url));
  }
  if (pathStartsWith(url, "/opener")) page.elements.push(popupLink());
  if (pathStartsWith(url, "/download")) page.elements.push(...downloadElements());
  if (pathStartsWith(url, "/long")) page.elements.push(...longPageElements());
  if (pathStartsWith(url, "/states")) page.elements.push(...stateElements());
  if (pathStartsWith(url, "/big")) page.loadRequests.push(...bigLoadRequests(url));
  if (pathStartsWith(url, "/frames")) {
    const slots = frameSlots(url, options.nextFrameId ?? counter(2));
    page.elements.push(...frameOwners(slots));
    page.frames = slots.map((slot) => frameDocument(slot, frameId, slot.src, "load"));
  }
  const warmup = warmupPage(url, frameId, options.nextFrameId ?? counter(2));
  if (warmup !== undefined) {
    page.elements.push(...warmup.elements);
    page.frames.push(...warmup.frames);
    if (warmup.title !== undefined) page.title = warmup.title;
  }
  const prefix = options.refPrefix ?? "";
  if (prefix !== "") page.elements = page.elements.map((element) => withRefPrefix(element, prefix));
  return page;
}

function withRefPrefix(element: PageElement, prefix: string): PageElement {
  const prefixed = { ...element, ref: prefix + element.ref };
  if (element.opens !== undefined) prefixed.opens = prefix + element.opens;
  return prefixed;
}
