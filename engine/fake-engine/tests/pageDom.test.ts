import { describe, expect, it } from "vitest";
import type { Gesture } from "@antidetect/contracts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { CHALLENGE_TOKEN } from "../src/pageModel.ts";
import { sampleDesktopConfig } from "../src/sampleDeviceConfig.ts";

// evaluate runs page script against the rendered page model (python-client
// spec D6, 3.3 "Hidden input" and "Selector quoting").
const CHALLENGE_URL = "https://example.com/challenge";
const TOKEN_INPUT = "input[name=cf-turnstile-response]";

function launchedOn(url: string): FakeEngine {
  const engine = new FakeEngine();
  engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
  engine.navigate({ url });
  return engine;
}

async function json(engine: FakeEngine, script: string): Promise<unknown> {
  const result = await engine.evaluate({ script });
  if (!result.ok) throw new Error(`evaluate failed: ${result.error}`);
  return result.json;
}

function clickGesture(x: number, y: number): Gesture {
  return { type: "pointer", touch: false, pointer: { kind: "click", button: "left", path: [{ x, y, offsetMs: 0 }] } };
}

describe("evaluate on the page DOM", () => {
  it("returns the completion value as JSON", async () => {
    const engine = launchedOn("https://example.com/");
    expect(await json(engine, "1 + 1")).toBe(2);
    expect(await json(engine, "({ a: [1, 'b'] })")).toEqual({ a: [1, "b"] });
    expect(await json(engine, "void 0")).toBeNull();
    expect(await json(engine, "location.href")).toBe("https://example.com/");
  });

  it("answers the viewport script with the screen's avail size", async () => {
    const engine = launchedOn("https://example.com/");
    const { screen } = sampleDesktopConfig();
    expect(await json(engine, "[innerWidth, innerHeight]")).toEqual([screen.availWidth, screen.availHeight]);
  });

  it("reports a thrown page script as ok false with its message", async () => {
    const engine = launchedOn("https://example.com/");
    expect(await engine.evaluate({ script: "throw new TypeError('boom')" })).toEqual({
      kind: "script",
      world: "isolated",
      ok: false,
      error: "boom",
    });
  });

  it("reads typed text from the textbox value", async () => {
    const engine = launchedOn("https://example.com/");
    engine.type({ ref: "e2", text: "hello", humanInput: true });
    expect(await json(engine, "document.querySelector('[data-ref=e2]').value")).toBe("hello");
    expect(await json(engine, "document.body.innerText")).toContain("Welcome");
  });

  it("keeps text typed while a script awaits a Promise, and still writes back what the script changed", async () => {
    const engine = launchedOn("https://example.com/");
    const pending = json(engine, "new Promise((resolve) => setTimeout(() => resolve(document.querySelector('[data-ref=e2]').value), 20))");
    engine.type({ ref: "e2", text: "hello", humanInput: true });
    expect(await pending).toBe("");
    expect(await json(engine, "document.querySelector('[data-ref=e2]').value")).toBe("hello");

    const setting = json(engine, "new Promise((resolve) => setTimeout(() => { document.querySelector('[data-ref=e2]').value = 'set'; resolve(1); }, 20))");
    engine.type({ ref: "e2", text: "!", humanInput: true });
    await setting;
    expect(await json(engine, "document.querySelector('[data-ref=e2]').value")).toBe("set");
  });

  it("fills the hidden response input when a click gesture lands on the challenge widget", async () => {
    const engine = launchedOn(CHALLENGE_URL);
    const read = `document.querySelector(${JSON.stringify(TOKEN_INPUT)}).value`;
    expect(await json(engine, read)).toBe("");
    const widget = engine.snapshot().elements.find((element) => element.ref === "e5");
    if (!widget) throw new Error("the challenge page has no e5");
    engine.dispatchGesture({ gesture: clickGesture(widget.box.x + 20, widget.box.y + 30) });
    expect(await json(engine, read)).toBe(CHALLENGE_TOKEN);
  });

  it("matches a selector that holds both quote kinds", async () => {
    const engine = launchedOn(CHALLENGE_URL);
    expect(await json(engine, `document.querySelectorAll(${JSON.stringify(`div[title="Cloudflare's challenge"]`)}).length`)).toBe(1);
  });
});
