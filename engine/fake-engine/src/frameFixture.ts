// The /frames fixture: a cross-origin challenge frame in the shape of the
// hCaptcha and reCAPTCHA frames, and a hidden same-origin frame. Child element
// refs follow the snapshot form "f<id>n<k>". The challenge frame has a
// checkbox, a heading and a Verify button that posts to its own origin; Verify
// also navigates the frame to /frame/solved.

import type { FrameId, LoadPhase } from "@antidetect/contracts";
import { getRequest, jsonResponse, postJson, resolveUrl, textResponse } from "./fixtureRequests.ts";
import type { ChildFrame, DocumentModel, PageElement } from "./pageModel.ts";

export const CHALLENGE_FRAME_URL = "https://challenge.example.net/frame?sitekey=fake-sitekey-123";

// The Turnstile frame of the /challenge page, on a challenge origin of
// window-synchronizer spec 2.8.
export const TURNSTILE_FRAME_URL = "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile/if/ov2/fake/normal";

export interface FrameSlot {
  id: FrameId;
  name: string;
  src: string;
  isOOPIF: boolean;
}

function titleOf(url: string): string {
  return new URL(url).host;
}

function challengeElements(frameId: FrameId): PageElement[] {
  const ref = (n: number): string => `${frameId}n${n}`;
  const verify = (doc: DocumentModel) => {
    const human = doc.elements.find((element) => element.ref === ref(2))?.checked === true;
    return postJson(resolveUrl(doc.url, "/api/verify"), { sitekey: "fake-sitekey-123", human }, [], jsonResponse(200, { pass: human }));
  };
  return [
    { ref: ref(1), role: "heading", name: "Select all images", box: { x: 8, y: 4, width: 284, height: 18 }, focusable: false, editable: false, value: "" },
    {
      ref: ref(2), role: "checkbox", name: "I am human", box: { x: 8, y: 30, width: 20, height: 20 }, focusable: true, editable: false, value: "",
      checked: false, label: { text: "I am human", box: { x: 36, y: 30, width: 140, height: 20 } },
    },
    {
      ref: ref(3), role: "button", name: "Verify", box: { x: 210, y: 30, width: 80, height: 36 }, focusable: true, editable: false, value: "",
      action: { kind: "request", build: verify },
    },
    {
      ref: ref(4), role: "link", name: "Solved page", box: { x: 8, y: 56, width: 90, height: 16 }, focusable: true, editable: false, value: "",
      action: { kind: "navigate", url: "/frame/solved" },
    },
  ];
}

// The document of a child frame at url.
export function frameDocument(slot: FrameSlot, parentFrameId: FrameId, url: string, loadState: LoadPhase): ChildFrame {
  const path = new URL(url).pathname;
  const elements: PageElement[] = path === "/frame"
    ? challengeElements(slot.id)
    : [{ ref: `${slot.id}n1`, role: "heading", name: path === "/frame/solved" ? "Solved" : "Inner frame", box: { x: 8, y: 8, width: 200, height: 24 }, focusable: false, editable: false, value: "" }];
  const loadRequests = path === "/frame"
    ? [getRequest(resolveUrl(url, "/challenge.js"), "script", "document", textResponse("text/javascript", "window.challenge = 1;"))]
    : [];
  return { frameId: slot.id, parentFrameId, name: slot.name, isOOPIF: slot.isOOPIF, url, title: titleOf(url), elements, loadRequests, loadState };
}

export function frameSlots(pageUrl: string, nextFrameId: () => FrameId): FrameSlot[] {
  return [
    { id: nextFrameId(), name: "challenge-frame", src: CHALLENGE_FRAME_URL, isOOPIF: true },
    { id: nextFrameId(), name: "inner", src: resolveUrl(pageUrl, "/frames/inner"), isOOPIF: false },
  ];
}

export function turnstileSlot(nextFrameId: () => FrameId): FrameSlot {
  return { id: nextFrameId(), name: "turnstile", src: TURNSTILE_FRAME_URL, isOOPIF: true };
}

// The iframe elements of the main document: the challenge frame and the
// hidden inner frame.
export function frameOwners(slots: FrameSlot[]): PageElement[] {
  return slots.map((slot, index) => ({
    ref: `e${5 + index}`,
    role: "iframe",
    name: index === 0 ? "Challenge" : "Inner",
    box: index === 0 ? { x: 16, y: 216, width: 304, height: 82 } : { x: 0, y: 0, width: 0, height: 0 },
    focusable: false,
    editable: false,
    value: "",
    frame: { id: slot.id, name: slot.name, src: slot.src },
    ...(index === 0 ? {} : { hidden: true }),
  }));
}
