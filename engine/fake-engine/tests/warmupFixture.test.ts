import { describe, expect, it } from "vitest";
import { WARMUP_CAPTCHA_TITLE, WARMUP_CONSENT_FRAME_URL, WARMUP_EXTERNAL_HOST, WARMUP_SEARCH_AD_HOSTS, WARMUP_SEARCH_LIST_HOSTS } from "../src/warmupFixture.ts";
import { clickRef, json, keys, launchedOn } from "./support/engine.ts";

// The fixtures of profile-warmup spec 2.5, 2.6 and 2.9.
const SITE = "https://www.site.test";

// The shape of the robot's link read: one fixed isolated-world script.
const READ_LINKS = `[...document.querySelectorAll('a')].map((a) => {
  const r = a.getBoundingClientRect();
  return { href: a.href, text: a.textContent, target: a.target, box: { x: r.x, y: r.y, width: r.width, height: r.height } };
})`;

interface ReadLink {
  href: string;
  text: string;
  target: string;
  box: { x: number; y: number; width: number; height: number };
}

function names(engine: ReturnType<typeof launchedOn>): string[] {
  return engine.snapshot().elements.map((element) => `${element.role}:${element.name}`);
}

describe("/warmup/links", () => {
  it("returns every anchor with href, target and box to an isolated read", async () => {
    const engine = launchedOn(`${SITE}/warmup/links`);
    const links = (await json(engine, READ_LINKS, { world: "isolated" })) as ReadLink[];
    const byText = new Map(links.map((entry) => [entry.text, entry]));
    expect(byText.get("Local news today")).toEqual({ href: `${SITE}/warmup/article/1`, text: "Local news today", target: "", box: { x: 16, y: 240, width: 260, height: 24 } });
    expect(byText.get("Sport results")?.href).toBe("https://sport.site.test/warmup/article/3");
    expect(new URL(byText.get("Partner site")?.href ?? "").host).toBe(WARMUP_EXTERNAL_HOST);
    expect(byText.get("Open in a new tab")?.target).toBe("_blank");
    expect(byText.get("Jump to comments")?.href).toBe(`${SITE}/warmup/links#comments`);
    expect(byText.get("Annual report")?.href).toMatch(/\.pdf$/);
    expect(["Sign in", "Cart", "Checkout"].map((text) => byText.get(text)?.href)).toEqual([`${SITE}/account/login`, `${SITE}/cart`, `${SITE}/checkout`]);
    expect(byText.get("Tiny")?.box).toMatchObject({ width: 4, height: 4 });
    expect(byText.get("Read more below")?.box.y).toBeGreaterThan((await json(engine, "innerHeight")) as number);
  });

  it("follows an internal link on a click and opens the target=_blank link in a new tab", () => {
    const engine = launchedOn(`${SITE}/warmup/links`);
    clickRef(engine, "e5");
    expect(engine.snapshot().url).toBe(`${SITE}/warmup/article/1`);
    engine.navigate({ url: `${SITE}/warmup/links` });
    const before = engine.listTabs().tabs.length;
    clickRef(engine, "e9");
    expect(engine.listTabs().tabs.length).toBe(before + 1);
  });
});

describe("/warmup/banner and /warmup/frame-banner", () => {
  it("shows the banner buttons in the main frame", () => {
    const engine = launchedOn(`${SITE}/warmup/banner`);
    expect(names(engine)).toEqual(expect.arrayContaining(["button:Accept all", "button:Reject all", "button:Cookie settings"]));
  });

  it("shows the banner in a visible child frame that list_frames reports", async () => {
    const engine = launchedOn(`${SITE}/warmup/frame-banner`);
    const frames = engine.listFrames().frames;
    expect(frames).toHaveLength(2);
    expect(frames[1]).toMatchObject({ frameId: "f2", parentFrameId: "f1", url: WARMUP_CONSENT_FRAME_URL, name: "consent", isOOPIF: true, visible: true, loadState: "load" });
    expect(await json(engine, "[...document.querySelectorAll('button')].map((b) => b.textContent)", { frameId: "f2" })).toEqual(["Accept all", "Reject all", "Cookie settings"]);
    const accept = engine.snapshot().elements.find((element) => element.ref === "f2n2");
    expect(accept).toMatchObject({ role: "button", name: "Accept all", box: { x: 34, y: 810 } });
    clickRef(engine, "f2n2");
    expect(engine.inputEvents.at(-1)?.ref).toBe("f2n2");
  });
});

describe("stop rule fixtures", () => {
  it("shows a visible password input on /warmup/login", async () => {
    const engine = launchedOn(`${SITE}/warmup/login`);
    expect(await json(engine, "document.querySelector('input[type=password]').checkVisibility()")).toBe(true);
  });

  it("keeps the title Just a moment... on /warmup/captcha", () => {
    const engine = launchedOn(`${SITE}/warmup/captcha`);
    expect(engine.snapshot().title).toBe(WARMUP_CAPTCHA_TITLE);
    engine.navigate({ url: `${SITE}/warmup/captcha` });
    expect(engine.snapshot().title).toBe(WARMUP_CAPTCHA_TITLE);
  });
});

describe("/warmup/search", () => {
  it("has a search box nearest the top that takes typed text, and result and ad links", async () => {
    const engine = launchedOn(`${SITE}/warmup/search?q=wetter`);
    const editable = engine.snapshot().elements.filter((element) => element.editable).sort((a, b) => a.box.y - b.box.y);
    expect(editable[0]).toMatchObject({ ref: "e5", role: "textbox", name: "Search the web" });
    const hosts = ((await json(engine, READ_LINKS)) as ReadLink[]).map((entry) => new URL(entry.href).host);
    expect(hosts).toEqual(expect.arrayContaining([...WARMUP_SEARCH_LIST_HOSTS, ...WARMUP_SEARCH_AD_HOSTS]));
    clickRef(engine, "e5");
    engine.dispatchGesture({ gesture: keys("End", "s") });
    expect(engine.snapshot().tree.children.find((node) => node.ref === "e5")?.value).toBe("wetters");
    expect(await json(engine, "document.activeElement.value")).toBe("wetters");
  });
});

describe("/warmup/form and /warmup/video", () => {
  it("offers a form, a cart and a subscribe button", () => {
    const engine = launchedOn(`${SITE}/warmup/form`);
    expect(names(engine)).toEqual(expect.arrayContaining(["textbox:Your email", "button:Send", "button:Add to cart", "button:Subscribe", "link:Checkout"]));
  });

  it("offers a play button beside skip-ad and subscribe buttons", () => {
    const engine = launchedOn(`${SITE}/warmup/video`);
    expect(names(engine)).toEqual(expect.arrayContaining(["button:Play", "button:Skip ad", "button:Subscribe", "link:Next video"]));
  });
});
