import { describe, expect, it } from "vitest";
import { validateDeviceConfig } from "@antidetect/contracts";
import { FakeEngine } from "../src/fakeEngine.ts";
import { sampleDesktopConfig, sampleMobileConfig } from "../src/sampleDeviceConfig.ts";

describe("FakeEngine", () => {
  it("launches from a valid device config", () => {
    const engine = new FakeEngine();
    const result = engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    expect(result.sessionId).toMatch(/^fake-session-/);
  });

  it("records the formFill launch field, and reads an absent field as on", () => {
    const engine = new FakeEngine();
    const launch = { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" };
    engine.launch({ ...launch, formFill: false });
    expect(engine.launchedFormFill()).toBe(false);
    engine.launch(launch);
    expect(engine.launchedFormFill()).toBe(true);
  });

  it("rejects a method before launch", () => {
    const engine = new FakeEngine();
    expect(() => engine.snapshot()).toThrowError(/launch first/);
  });

  it("rejects an invalid device config", () => {
    const engine = new FakeEngine();
    const broken = sampleDesktopConfig() as unknown as Record<string, unknown>;
    delete broken.timezone;
    expect(() => engine.launch({ deviceConfig: broken as never, proxy: null, userDataDir: "/tmp/p1" })).toThrowError(
      /timezone/,
    );
  });

  it("returns a snapshot with stable element refs after navigate", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: "https://example.com/account" });
    const snapshot = engine.snapshot();
    expect(snapshot.url).toBe("https://example.com/account");
    expect(snapshot.title).toBe("example.com/account");
    const refs = snapshot.elements.map((element) => element.ref);
    expect(refs).toEqual(["e1", "e2", "e3", "e4"]);
  });

  it("records a click as an input event carrying the humanInput flag", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: "https://example.com" });
    engine.click({ ref: "e3", humanInput: true });
    expect(engine.inputEvents).toHaveLength(1);
    const event = engine.inputEvents[0];
    expect(event?.type).toBe("click");
    expect(event?.ref).toBe("e3");
    expect(event?.humanInput).toBe(true);
  });

  it("keeps the humanInput flag false when the caller sends false", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: "https://example.com" });
    engine.press({ ref: "e2", key: "Enter", humanInput: false });
    expect(engine.inputEvents[0]?.humanInput).toBe(false);
  });

  it("types into an editable element and reflects the text in a later snapshot", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: "https://example.com" });
    engine.type({ ref: "e2", text: "hello", humanInput: true });
    const snapshot = engine.snapshot();
    const textbox = snapshot.tree.children.find((node) => node.ref === "e2");
    expect(textbox?.value).toBe("hello");
  });

  it("rejects an action on an unknown ref", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: "https://example.com" });
    expect(() => engine.click({ ref: "nope", humanInput: true })).toThrowError(/no element nope/);
  });

  it("readFingerprint returns exactly the launched device config surfaces", () => {
    const engine = new FakeEngine();
    const config = sampleMobileConfig();
    engine.launch({ deviceConfig: config, proxy: null, userDataDir: "/tmp/p2" });
    const fingerprint = engine.readFingerprint();
    expect(fingerprint).toEqual(config);
    expect(validateDeviceConfig(fingerprint).valid).toBe(true);
  });

  it("readFingerprint echoes navigator.webdriver from the launch config (automation-port D5)", () => {
    const engine = new FakeEngine();
    const config = sampleDesktopConfig();
    config.navigator.webdriver = false;
    engine.launch({ deviceConfig: config, proxy: null, userDataDir: "/tmp/p1" });
    expect(engine.readFingerprint().navigator.webdriver).toBe(false);
  });

  it("refuses a launch config whose navigator.webdriver is not a boolean", () => {
    const engine = new FakeEngine();
    const config = sampleDesktopConfig() as unknown as { navigator: Record<string, unknown> };
    config.navigator.webdriver = "false";
    expect(() =>
      engine.launch({ deviceConfig: config as never, proxy: null, userDataDir: "/tmp/p1" }),
    ).toThrowError(/navigator.webdriver must be boolean/);
  });

  it("marks evaluate as script, not input", async () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    const result = await engine.evaluate({ script: "1 + 1" });
    expect(result.kind).toBe("script");
    expect(result.ok).toBe(true);
    expect(engine.inputEvents).toHaveLength(0);
    expect(engine.evaluatedScripts).toEqual(["1 + 1"]);
  });

  it("records the navigation as a console message and a network request", () => {
    const engine = new FakeEngine();
    engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
    engine.navigate({ url: "https://example.com" });
    expect(engine.readConsole().messages[0]?.text).toContain("example.com");
    expect(engine.readNetwork().requests[0]?.url).toBe("https://example.com");
  });
});
