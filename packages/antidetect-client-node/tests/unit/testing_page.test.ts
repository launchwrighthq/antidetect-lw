import { AssertionError } from "node:assert";
import { describe, expect, it } from "vitest";
import { AntidetectError, ButtonHeld, ButtonNotHeld, KeyHeld, KeyNotHeld, NoHistory, NoSuchRef, NotLaunched, TimeoutError, TouchUnavailable } from "../../src/index.ts";
import { FakeSession } from "../../src/testing.ts";

describe("FakeSession scripting rules", () => {
  it("names the member of an unscripted value", async () => {
    await expect(new FakeSession().snapshot()).rejects.toThrow(new AssertionError({ message: "FakeSession.snapshot has no scripted answer" }));
  });

  it("records actions that need no answer", async () => {
    const fake = new FakeSession();
    await fake.click("e1");
    await fake.clickAt(5, 6);
    await fake.waitFor({ text: "Done" });
    expect(fake.calls).toEqual([
      ["click", { ref: "e1" }],
      ["click_at", { x: 5, y: 6, button: "left" }],
      ["wait_for", { text: "Done", networkIdle: false, timeoutMs: 5000 }],
    ]);
  });

  it("plays answers in order and repeats the last", async () => {
    const fake = new FakeSession();
    fake.answer("evaluate", 1);
    fake.answer("evaluate", 2);
    expect([await fake.evaluate("x"), await fake.evaluate("x"), await fake.evaluate("x")]).toEqual([1, 2, 2]);
  });

  it("throws an Error given as an answer", async () => {
    const fake = new FakeSession();
    fake.answer("click", new NoSuchRef("no_such_ref", "gone", 422));
    await expect(fake.click("e9")).rejects.toBeInstanceOf(NoSuchRef);
  });

  it("refuses an answer to an unknown member and a camelCase name", () => {
    expect(() => new FakeSession().answer("goto", "x")).toThrow(/has no method goto/);
    expect(() => new FakeSession().answer("clickAt", null)).toThrow(/snake_case/);
  });

  it("scripts the selector helpers with page()", async () => {
    const fake = new FakeSession();
    fake.page({ text: "Welcome back", inputs: { "input[name=token]": "abc" } });
    expect(await fake.innerText()).toBe("Welcome back");
    expect(await fake.inputValue("input[name=token]")).toBe("abc");
    expect(await fake.inputValue("#missing")).toBeNull();
    expect(await fake.count("input[name=token]")).toBe(1);
    expect(await fake.count("#missing")).toBe(0);
    await expect(fake.innerText({ selector: "h1" })).rejects.toThrow(/inner_text/);
  });

  it("refuses calls after close", async () => {
    const fake = new FakeSession();
    await fake.close();
    expect(fake.closed).toBe(true);
    await expect(fake.click("e1")).rejects.toBeInstanceOf(NotLaunched);
  });

  it("records a tool call with its arguments", async () => {
    const fake = new FakeSession();
    fake.addElement("#email");
    await fake.locator("#email").fill("a@b.c");
    expect(fake.calls.at(-1)).toEqual(["locator_fill", { selector: "#email", text: "a@b.c", timeoutMs: 30000 }]);
  });

  it("lets an answer override a tool", async () => {
    const fake = new FakeSession();
    fake.answer("load_state", { navigationCount: 9, url: "https://x.test/", phase: "load", idle: true });
    expect(await fake.url()).toBe("https://x.test/");
  });

  it("commits the URL of a navigate with no answer", async () => {
    const fake = new FakeSession();
    const result = await fake.navigate("https://x.test/a");
    expect([result.url, result.status]).toEqual(["https://x.test/a", 200]);
    expect((await fake.loadState()).navigationCount).toBe(1);
  });

  it("answers navigation waits from queued navigations", async () => {
    const fake = new FakeSession();
    fake.addNavigation("https://x.test/inbox");
    expect(String(await fake.expectNavigation(() => undefined))).toBe("https://x.test/inbox");
    fake.addNavigation("https://x.test/a");
    fake.addNavigation("https://x.test/done");
    expect(await fake.waitForUrl("*/done")).toBe("https://x.test/done");
    await expect(fake.waitForUrl("*/never")).rejects.toBeInstanceOf(TimeoutError);
  });

  it("gives a hidden element no box and refuses a check of a plain element", async () => {
    const fake = new FakeSession();
    fake.addElement("#hidden", { visible: false });
    fake.addElement("#plain");
    expect(await fake.locator("#hidden").boundingBox()).toBeNull();
    const error = await fake.locator("#plain").check().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AntidetectError);
    expect([(error as AntidetectError).code, (error as AntidetectError).status]).toEqual(["invalid_argument", 400]);
  });

  it("refuses an action on a hidden element but allows focus", async () => {
    const fake = new FakeSession();
    fake.addElement("#hidden", { visible: false });
    await expect(fake.locator("#hidden").click()).rejects.toBeInstanceOf(TimeoutError);
    await fake.locator("#hidden").focus();
    expect(await fake.locator("#hidden").isVisible()).toBe(false);
  });

  it("answers dialogs by the policy at the time they open", async () => {
    const fake = new FakeSession();
    fake.addDialog("first");
    await fake.setDialogPolicy({ action: "accept" });
    fake.addDialog("Name?", { type: "prompt", defaultPrompt: "x" });
    await fake.setDialogPolicy({ action: "show" });
    fake.addDialog("blocked");
    fake.addDialog("Leave site?", { type: "beforeunload" });
    expect((await fake.dialogs()).map((dialog) => [dialog.message, dialog.outcome])).toEqual([
      ["first", "dismissed"],
      ["Name?", "accepted"],
      ["blocked", "pending"],
      ["Leave site?", "pending"],
    ]);
    expect((await fake.dialogs({ since: 2 })).map((dialog) => dialog.message)).toEqual(["blocked", "Leave site?"]);
  });

  it("accepts a beforeunload under dismiss", async () => {
    const fake = new FakeSession();
    fake.addDialog("Leave site?", { type: "beforeunload" });
    fake.addDialog("Sure?", { type: "confirm" });
    expect((await fake.dialogs()).map((dialog) => [dialog.type, dialog.outcome])).toEqual([
      ["beforeunload", "accepted"],
      ["confirm", "dismissed"],
    ]);
  });

  it("reads title, content and frames from the scripted page", async () => {
    const fake = new FakeSession();
    fake.page({ url: "https://x.test/", title: "X", html: "<p>x</p>" });
    const frameId = fake.addFrame("https://pay.test/widget", { name: "pay", html: "<p>pay</p>" });
    expect(await fake.title()).toBe("X");
    expect(await fake.content()).toBe("<p>x</p>");
    expect(await fake.content({ frame: frameId })).toBe("<p>pay</p>");
    const frame = await fake.frame({ name: "pay" });
    expect([frame.frameId, frame.origin, frame.isOopif]).toEqual(["f2", "https://pay.test", true]);
    expect((await fake.frameEvents({ since: 0 })).map((event) => event.kind)).toEqual(["attached", "committed"]);
  });
});

describe("FakeSession input and history", () => {
  it("runs every input tool", async () => {
    const fake = new FakeSession();
    await fake.mouse.click(1, 2, { modifiers: ["Control"] });
    await fake.mouse.dblclick(1, 2);
    await fake.mouse.drag(1, 2, 3, 4, { via: [{ x: 2, y: 3 }] });
    await fake.mouse.press(1, 2, 120000);
    await fake.keyboard.press("Control+a");
    await fake.keyboard.insertText("hello");
    await fake.touch.pinch(1, 2, 2);
    await fake.touch.rotate(1, 2, 90);
    const element = fake.addElement("#hold");
    await fake.locator("#hold").hold(3000);
    await fake.locator("#hold").click({ modifiers: ["Shift"] });
    expect(fake.calls.map(([tool]) => tool)).toEqual([
      "click_at", "double_click_at", "mouse_drag", "mouse_press", "keyboard_press",
      "keyboard_insert_text", "touch_pinch", "touch_rotate", "locator_hold", "locator_click",
    ]);
    expect(fake.calls[2]?.[1].via).toEqual([{ x: 2, y: 3 }]);
    expect(fake.calls[8]?.[1].durationMs).toBe(3000);
    expect(element.count).toBe(1);
  });

  it("keeps held buttons and keys", async () => {
    const fake = new FakeSession();
    await expect(fake.mouse.up()).rejects.toBeInstanceOf(ButtonNotHeld);
    await fake.mouse.down({ x: 10, y: 20 });
    await expect(fake.mouse.down()).rejects.toBeInstanceOf(ButtonHeld);
    await fake.mouse.down({ button: "right" });
    await fake.mouse.up();
    await fake.mouse.up({ button: "right" });
    await fake.keyboard.down("Shift");
    await expect(fake.keyboard.down("Shift")).rejects.toBeInstanceOf(KeyHeld);
    await fake.keyboard.up("Shift");
    await expect(fake.keyboard.up("Shift")).rejects.toBeInstanceOf(KeyNotHeld);
  });

  it("moves along the history entries", async () => {
    const fake = new FakeSession();
    await expect(fake.goBack()).rejects.toBeInstanceOf(NoHistory);
    await fake.navigate("https://x.test/a");
    await fake.navigate("https://x.test/b");
    await expect(fake.goForward()).rejects.toBeInstanceOf(NoHistory);
    expect(String(await fake.goBack())).toBe("https://x.test/a");
    expect(await fake.url()).toBe("https://x.test/a");
    expect(String(await fake.goForward())).toBe("https://x.test/b");
    const count = (await fake.loadState()).navigationCount;
    expect(String(await fake.reload())).toBe("https://x.test/b");
    expect((await fake.loadState()).navigationCount).toBe(count + 1);
    await fake.goBack();
    await fake.navigate("https://x.test/c");
    await expect(fake.goForward()).rejects.toBeInstanceOf(NoHistory);
    expect(String(await fake.goBack())).toBe("https://x.test/a");
  });

  it("lets an answer override an input or history tool", async () => {
    const fake = new FakeSession();
    fake.answer("touch_pinch", new TouchUnavailable("touch_unavailable", "no touch screen", 422));
    fake.answer("go_back", { url: "https://x.test/scripted" });
    await expect(fake.touch.pinch(1, 2, 2)).rejects.toBeInstanceOf(TouchUnavailable);
    expect(String(await fake.goBack())).toBe("https://x.test/scripted");
  });
});
