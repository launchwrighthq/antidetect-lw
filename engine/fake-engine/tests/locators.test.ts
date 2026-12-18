import { describe, expect, it } from "vitest";
import type { FakeEngine } from "../src/fakeEngine.ts";
import { center, json, keys, launchedOn, pointer, snapshotBox } from "./support/engine.ts";
import { actScript, resolveScript, type ResolvedElement } from "./support/selectorEngine.ts";

// The locator selector engine of browser-client spec 2.4 (D4) runs against the
// fake page DOM through evaluate, in the page and in a frame.
const FORM_URL = "https://example.com/form";
const FRAMES_URL = "https://example.com/frames";

async function resolve(engine: FakeEngine, selector: string, frameId?: string): Promise<ResolvedElement[]> {
  return (await json(engine, resolveScript(selector), frameId === undefined ? {} : { frameId })) as ResolvedElement[];
}

async function refs(engine: FakeEngine, selector: string, frameId?: string): Promise<(string | null)[]> {
  return (await resolve(engine, selector, frameId)).map((match) => match.ref);
}

describe("selector kinds", () => {
  it("resolves CSS, text, role, label, placeholder and xpath on the form", async () => {
    const engine = launchedOn(FORM_URL);
    expect(await refs(engine, "input[type=email]")).toEqual(["e5"]);
    expect(await refs(engine, "css=select")).toEqual(["e9"]);
    expect(await refs(engine, "text=register")).toEqual(["e11"]);
    expect(await refs(engine, 'text="Regist"')).toEqual([]);
    expect(await refs(engine, 'role=button[name="show"]')).toEqual(["e12"]);
    expect(await refs(engine, 'role=button[name="Show" s]')).toEqual([]);
    expect(await refs(engine, "role=checkbox")).toEqual(["e7", "e8"]);
    expect(await refs(engine, "label=Country")).toEqual(["e9"]);
    expect(await refs(engine, 'label="I agree to the terms"')).toEqual(["e7"]);
    expect(await refs(engine, "placeholder=you@")).toEqual(["e5"]);
    expect(await refs(engine, "xpath=//button[text()='Ask name']")).toEqual(["e13"]);
  });

  it("searches an open shadow root with CSS and text=", async () => {
    const engine = launchedOn(FORM_URL);
    expect(await refs(engine, "text=Shadow action")).toEqual(["e15"]);
    const [shadow] = await resolve(engine, "button[data-ref=e15]");
    expect(shadow).toMatchObject({ box: { x: 16, y: 680, width: 140, height: 40 }, visible: true });
  });

  it("reads boxes and visibility from the page model", async () => {
    const engine = launchedOn(FORM_URL);
    const [email] = await resolve(engine, "label=Email");
    expect(email).toMatchObject({ ref: "e5", box: { x: 16, y: 240, width: 320, height: 40 }, visible: true });
    const [hidden] = await resolve(engine, "[data-ref=e17]");
    expect(hidden).toMatchObject({ box: { x: 0, y: 0, width: 0, height: 0 }, visible: false });
    const [newsBox] = await resolve(engine, "label=Send me news");
    expect(newsBox?.visible).toBe(false);
    const [newsLabel] = await resolve(engine, "label[for=in-e8]");
    expect(newsLabel).toMatchObject({ box: { x: 44, y: 404, width: 200, height: 24 }, visible: true });
    expect(await json(engine, "document.elementFromPoint(20, 590).getAttribute('data-ref')")).toBe("e11");
  });

  it("resolves inside a cross-origin frame with frame-local boxes", async () => {
    const engine = launchedOn(FRAMES_URL);
    const [human] = await resolve(engine, "role=checkbox", "f2");
    expect(human).toMatchObject({ ref: "f2n2", box: { x: 8, y: 30, width: 20, height: 20 }, visible: true });
    expect(await refs(engine, "text=Verify", "f2")).toEqual(["f2n3"]);
    expect(await refs(engine, "role=iframe")).toEqual(["e5", "e6"]);
  });
});

describe("state across evaluate calls", () => {
  it("keeps focus set by el.focus() and drops it on el.blur()", async () => {
    const engine = launchedOn(FORM_URL);
    await json(engine, actScript("label=Password", "(el) => el.focus()"));
    expect(engine.snapshot().focusedRef).toBe("e6");
    expect(await json(engine, "document.activeElement.getAttribute('data-ref')")).toBe("e6");
    await json(engine, actScript("label=Password", "(el) => el.blur()"));
    expect(engine.snapshot().focusedRef).toBeUndefined();
  });

  it("fills a field: click, select all, delete, type", async () => {
    const engine = launchedOn(FORM_URL);
    const email = snapshotBox(engine, "e5");
    engine.dispatchGesture({ gesture: pointer("click", [center(email)]) });
    engine.dispatchGesture({ gesture: keys("o", "l", "d") });
    expect(await json(engine, actScript("label=Email", "(el) => el.value"))).toBe("old");
    await json(engine, actScript("label=Email", "(el) => el.select()"));
    engine.dispatchGesture({ gesture: keys("Backspace", "a", "@", "b") });
    expect(await json(engine, actScript("label=Email", "(el) => el.value"))).toBe("a@b");
  });

  it("resolves a returned Promise before it answers", async () => {
    const engine = launchedOn(FORM_URL);
    expect(await json(engine, "new Promise((resolve) => setTimeout(() => resolve(document.title), 5))")).toBe("example.com/form");
    const failed = await engine.evaluate({ script: "Promise.reject(new Error('nope'))" });
    expect(failed).toMatchObject({ ok: false, error: "nope" });
  });

  it("reads a checkbox and a select changed by trusted input", async () => {
    const engine = launchedOn(FORM_URL);
    engine.dispatchGesture({ gesture: pointer("click", [center(snapshotBox(engine, "e9"))]) });
    engine.dispatchGesture({ gesture: keys("ArrowDown", "ArrowDown", "ArrowDown") });
    expect(await json(engine, actScript("label=Country", "(el) => [el.value, el.selectedIndex]"))).toEqual(["de", 2]);
    engine.dispatchGesture({ gesture: pointer("click", [{ x: 100, y: 412, offsetMs: 0 }]) });
    expect(await json(engine, actScript("label=Send me news", "(el) => el.checked"))).toBe(true);
  });
});
