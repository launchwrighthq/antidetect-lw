// The /warmup/ fixtures of the profile-warmup spec (2.5, 2.6, 2.9) on any host:
//   /warmup/links         a link of each kind that the link rules keep or drop
//   /warmup/banner        cookie banner buttons in the main frame
//   /warmup/frame-banner  the same buttons in a visible cross-origin child frame
//   /warmup/login         a visible password input
//   /warmup/captcha       the title "Just a moment..." that stays
//   /warmup/search?q=     a search box, results on list hosts and ads on others
//   /warmup/form          a form, a cart button and a subscribe button
//   /warmup/video         a player with a play button, a skip-ad and a subscribe button
// Base elements e1 to e4 stay, so the refs here start at e5.

import type { Box, FrameId } from "@antidetect/contracts";
import { resolveUrl } from "./fixtureRequests.ts";
import type { ChildFrame, PageElement } from "./pageModel.ts";

export const WARMUP_CAPTCHA_TITLE = "Just a moment...";
export const WARMUP_CONSENT_FRAME_URL = "https://consent.example.net/banner";
// The external host of /warmup/links and the result and ad hosts of /warmup/search.
export const WARMUP_EXTERNAL_HOST = "other-site.example.org";
export const WARMUP_SEARCH_LIST_HOSTS = ["news.example.de", "wetter.example.de"] as const;
export const WARMUP_SEARCH_AD_HOSTS = ["ads.example.net", "shop.example.com"] as const;

export interface WarmupPage {
  elements: PageElement[];
  frames: ChildFrame[];
  title?: string;
}

function element(ref: string, role: string, name: string, box: Box, extra: Partial<PageElement> = {}): PageElement {
  const focusable = role === "button" || role === "link" || extra.editable === true;
  return { ref, role, name, box, focusable, editable: false, value: "", ...extra };
}

function link(ref: string, name: string, url: string, box: Box, newTab = false): PageElement {
  return element(ref, "link", name, box, { action: newTab ? { kind: "popup", url } : { kind: "navigate", url } });
}

function row(y: number, width = 260, height = 24): Box {
  return { x: 16, y, width, height };
}

function bareHost(url: string): string {
  return new URL(url).hostname.replace(/^www\./, "");
}

// Kept: e5, e6 (internal), e7 (subdomain). Dropped: e8 external host, e9
// target=_blank, e10 fragment, e11 download, e12 to e14 account and money
// words, e15 a 4x4 px box, e16 below the viewport.
function linkElements(url: string): PageElement[] {
  const at = (path: string): string => resolveUrl(url, path);
  return [
    link("e5", "Local news today", at("/warmup/article/1"), row(240)),
    link("e6", "Weather report", at("/warmup/article/2"), row(280)),
    link("e7", "Sport results", `https://sport.${bareHost(url)}/warmup/article/3`, row(320)),
    link("e8", "Partner site", `https://${WARMUP_EXTERNAL_HOST}/warmup/article/4`, row(360)),
    link("e9", "Open in a new tab", at("/warmup/article/5"), row(400), true),
    link("e10", "Jump to comments", at("#comments"), row(440)),
    link("e11", "Annual report", at("/files/annual-report.pdf"), row(480)),
    link("e12", "Sign in", at("/account/login"), row(520)),
    link("e13", "Cart", at("/cart"), row(560)),
    link("e14", "Checkout", at("/checkout"), row(600)),
    link("e15", "Tiny", at("/warmup/article/6"), { x: 16, y: 640, width: 4, height: 4 }),
    link("e16", "Read more below", at("/warmup/article/7"), row(2400)),
  ];
}

function bannerButtons(ref: (n: number) => string, top: number): PageElement[] {
  return [
    element(ref(1), "heading", "We value your privacy", { x: 16, y: top, width: 400, height: 24 }),
    element(ref(2), "button", "Accept all", { x: 16, y: top + 40, width: 140, height: 40 }),
    element(ref(3), "button", "Reject all", { x: 172, y: top + 40, width: 140, height: 40 }),
    element(ref(4), "button", "Cookie settings", { x: 328, y: top + 40, width: 160, height: 40 }),
  ];
}

function bannerElements(): PageElement[] {
  return bannerButtons((n) => `e${4 + n}`, 840);
}

function frameBannerPage(url: string, frameId: FrameId, nextFrameId: () => FrameId): WarmupPage {
  const id = nextFrameId();
  const owner = element("e5", "iframe", "Consent", { x: 16, y: 760, width: 604, height: 124 }, { frame: { id, name: "consent", src: WARMUP_CONSENT_FRAME_URL } });
  const frame: ChildFrame = {
    frameId: id,
    parentFrameId: frameId,
    name: "consent",
    isOOPIF: new URL(WARMUP_CONSENT_FRAME_URL).origin !== new URL(url).origin,
    url: WARMUP_CONSENT_FRAME_URL,
    title: new URL(WARMUP_CONSENT_FRAME_URL).host,
    elements: bannerButtons((n) => `${id}n${n}`, 8),
    loadRequests: [],
    loadState: "load",
  };
  return { elements: [owner, link("e6", "Local news today", resolveUrl(url, "/warmup/article/1"), row(240))], frames: [frame] };
}

function loginElements(): PageElement[] {
  return [
    element("e5", "textbox", "Email", { x: 16, y: 240, width: 320, height: 40 }, { editable: true, inputType: "email" }),
    element("e6", "textbox", "Password", { x: 16, y: 296, width: 320, height: 40 }, { editable: true, inputType: "password" }),
    element("e7", "button", "Sign in", { x: 16, y: 352, width: 120, height: 40 }),
  ];
}

// The search box sits above the base textbox e2, so it is the editable element
// nearest the top. Its role is textbox: pageRender.ts renders only a textbox as
// an <input>, and evaluate loses the value of an editable <div>. Results
// alternate between list hosts and ads.
function searchElements(url: string): PageElement[] {
  const query = new URL(url).searchParams.get("q") ?? "";
  const searchbox = element("e5", "textbox", "Search the web", { x: 400, y: 16, width: 480, height: 40 }, { editable: true, inputType: "text", value: query });
  const results = [
    link("e6", "Ad: Cheap flights", `https://${WARMUP_SEARCH_AD_HOSTS[0]}/click?id=1`, row(240, 400)),
    link("e7", "News of the day", `https://${WARMUP_SEARCH_LIST_HOSTS[0]}/article/1`, row(280, 400)),
    link("e8", "Ad: Shoes on sale", `https://${WARMUP_SEARCH_AD_HOSTS[1]}/sale`, row(320, 400)),
    link("e9", "Weather this week", `https://${WARMUP_SEARCH_LIST_HOSTS[1]}/forecast`, row(360, 400)),
  ];
  return [searchbox, ...results];
}

function formElements(url: string): PageElement[] {
  return [
    element("e5", "textbox", "Your email", { x: 16, y: 240, width: 320, height: 40 }, { editable: true, inputType: "email" }),
    element("e6", "button", "Send", { x: 16, y: 296, width: 120, height: 40 }),
    element("e7", "button", "Add to cart", { x: 16, y: 352, width: 140, height: 40 }),
    element("e8", "button", "Subscribe", { x: 172, y: 352, width: 140, height: 40 }),
    link("e9", "Checkout", resolveUrl(url, "/checkout"), row(408)),
  ];
}

function videoElements(url: string): PageElement[] {
  return [
    element("e5", "group", "Video player", { x: 16, y: 240, width: 640, height: 360 }),
    element("e6", "button", "Play", { x: 296, y: 380, width: 80, height: 80 }),
    element("e7", "button", "Skip ad", { x: 540, y: 540, width: 100, height: 40 }),
    element("e8", "button", "Subscribe", { x: 16, y: 616, width: 140, height: 40 }),
    link("e9", "Next video", resolveUrl(url, "/watch/2"), row(672)),
  ];
}

function pathOf(url: string): string | undefined {
  try {
    return new URL(url).pathname;
  } catch {
    return undefined;
  }
}

// The fixture of a /warmup/ URL, or undefined for another path.
export function warmupPage(url: string, frameId: FrameId, nextFrameId: () => FrameId): WarmupPage | undefined {
  switch (pathOf(url)) {
    case "/warmup/links":
      return { elements: linkElements(url), frames: [] };
    case "/warmup/banner":
      return { elements: bannerElements(), frames: [] };
    case "/warmup/frame-banner":
      return frameBannerPage(url, frameId, nextFrameId);
    case "/warmup/login":
      return { elements: loginElements(), frames: [] };
    case "/warmup/captcha":
      return { elements: [element("e5", "heading", "Checking your browser", { x: 16, y: 240, width: 400, height: 32 })], frames: [], title: WARMUP_CAPTCHA_TITLE };
    case "/warmup/search":
      return { elements: searchElements(url), frames: [] };
    case "/warmup/form":
      return { elements: formElements(url), frames: [] };
    case "/warmup/video":
      return { elements: videoElements(url), frames: [] };
    default:
      return undefined;
  }
}
