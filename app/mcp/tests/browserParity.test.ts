// The browser-client tools (spec 2.2 to 2.7) on the reference fake engine, in
// the shape of a sign-up form with a captcha: the /form page with labelled fields, a
// register request, a dialog, a slider and a link, and the /frames page with a
// cross-origin challenge frame.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CapturedRequest, FrameInfo } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createToolDispatcher, type ToolDispatcher } from "../src/index.ts";
import { fakeController, singleResolver, type InProcessController } from "./fakeController.ts";

let controller: InProcessController;
let dispatcher: ToolDispatcher;

async function tool<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await dispatcher.run(name, args);
  return result.structuredContent as T;
}

async function failure(name: string, args: Record<string, unknown>): Promise<string> {
  const result: CallToolResult = await dispatcher.call(name, args);
  expect(result.isError, name).toBe(true);
  return (result.content as { text: string }[])[0]?.text ?? "";
}

beforeEach(async () => {
  controller = fakeController();
  await controller.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/browser-parity" });
  dispatcher = createToolDispatcher(singleResolver(controller));
});

describe("the form flow on the fake engine", () => {
  beforeEach(async () => {
    expect(await tool("navigate", { url: "https://app.example.com/form" })).toMatchObject({ url: "https://app.example.com/form" });
  });

  it("fills, checks and selects with trusted gestures, and the register response carries the values", async () => {
    await tool("locator_fill", { selector: "label=Email", text: "anna@example.com" });
    expect(await tool("locator_query", { selector: "label=Email" })).toMatchObject({ count: 1, value: "anna@example.com" });
    await tool("locator_check", { selector: 'role=checkbox[name="I agree"]' });
    expect(await tool("locator_query", { selector: 'role=checkbox[name="I agree"]' })).toMatchObject({ checked: true });
    await tool("locator_select_option", { selector: "label=Country", label: "Italy" });
    expect(await tool("locator_query", { selector: "label=Country" })).toMatchObject({ value: "it" });

    await tool("start_network_capture", { urls: ["*/api/*"] });
    const { waitId } = await tool<{ waitId: string }>("arm_response_wait", { url: "*/api/register*", method: "POST" });
    await tool("locator_click", { selector: 'role=button[name="Register"]' });
    const outcome = await tool<{ request: CapturedRequest; text: string }>("response_wait_outcome", { waitId, text: true, timeoutMs: 2000 });
    expect(outcome.request.status).toBe(200);
    expect(JSON.parse(outcome.text)).toMatchObject({ ok: true, user: { email: "anna@example.com", country: "it" } });
    expect(outcome.request.requestHeaders).toContainEqual({ name: "x-csrf-token", value: "fake-csrf-token" });

    const { requests } = await tool<{ requests: CapturedRequest[] }>("read_captured_requests", { urls: ["*/api/register"] });
    const register = requests.at(-1)!;
    const body = await tool<{ text: string }>("read_response_body", { requestId: register.requestId, text: true });
    expect(JSON.parse(body.text)).toMatchObject({ ok: true });
    await tool("stop_network_capture");

    const gestures = controller.engine.inputEvents.filter((event) => event.type === "gesture");
    expect(gestures.length).toBeGreaterThan(3);
    expect(gestures.every((event) => event.humanInput)).toBe(true);
  });

  it("checks a hidden box by its label, scrolls to a far button and finds a shadow button", async () => {
    await tool("locator_check", { selector: "label=Send me news" });
    expect(await tool("locator_query", { selector: "label=Send me news" })).toMatchObject({ checked: true });
    await tool("locator_click", { selector: "text=Far button" });
    expect(controller.engine.inputEvents.some((event) => event.type === "scroll" || event.gesture?.type === "scroll")).toBe(true);
    expect(await tool("locator_query", { selector: "text=Shadow action" })).toMatchObject({ count: 1 });
  });

  it("dismisses an alert by policy and records it", async () => {
    await tool("set_dialog_policy", { action: "dismiss", minDelayMs: 0, maxDelayMs: 0 });
    await tool("locator_click", { selector: "text=Show alert" });
    const { dialogs } = await tool<{ dialogs: Array<{ message: string }> }>("read_dialogs");
    expect(dialogs.map((dialog) => dialog.message)).toContain("Saved as draft");
  });

  it("waits for the URL a link click commits, and a missing element times out", async () => {
    const before = await tool<{ navigationCount: number }>("load_state");
    await tool("locator_click", { selector: 'role=link[name="Next page"]' });
    expect(await tool("wait_for_url", { url: "*/done", state: "load", timeoutMs: 2000 })).toMatchObject({ url: "https://app.example.com/done" });
    expect(await tool("wait_for_load_state", { minNavigationCount: before.navigationCount + 1, timeoutMs: 2000 })).toMatchObject({
      navigationCount: before.navigationCount + 1,
    });
    expect(await failure("locator_click", { selector: "#not-there", timeoutMs: 50 })).toMatch(/^timeout: /);
  });

  it("answers no_such_wait to a second outcome call and to an expired wait", async () => {
    const done = await tool<{ waitId: string }>("arm_response_wait", { url: "*/api/register*" });
    await tool("locator_click", { selector: 'role=button[name="Register"]' });
    await tool("response_wait_outcome", { waitId: done.waitId, timeoutMs: 2000 });
    expect(await failure("response_wait_outcome", { waitId: done.waitId, timeoutMs: 0 })).toMatch(/^no_such_wait: /);
    const expired = await tool<{ waitId: string }>("arm_response_wait", { url: "*/api/register*", expireMs: 20 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await failure("response_wait_outcome", { waitId: expired.waitId, timeoutMs: 0 })).toMatch(/^no_such_wait: /);
    expect(await failure("arm_response_wait", { url: "*", expireMs: 600001 })).toContain("expireMs must be 600000 or less");
  });

  it("types into the focused field with the keyboard tools", async () => {
    await tool("locator_focus", { selector: "label=Email" });
    await tool("keyboard_type", { text: "ab" });
    await tool("keyboard_press", { key: "Backspace" });
    expect(await tool("locator_query", { selector: "label=Email" })).toMatchObject({ value: "a" });
  });

  it("drags the slider and reads the page HTML", async () => {
    await tool("locator_drag_to", { selector: 'role=slider[name="Slide to verify"]', deltaX: 250 });
    expect(controller.engine.inputEvents.at(-1)?.gesture).toMatchObject({ type: "pointer", pointer: { kind: "drag" } });
    const content = await tool<{ url: string; html: string }>("page_content");
    expect(content.url).toBe("https://app.example.com/form");
    expect(content.html).toContain("Register");
  });

  it("writes, reads and clears cookies", async () => {
    const { results } = await tool<{ results: Array<{ ok: boolean }> }>("set_cookies", {
      cookies: [{ name: "sid", value: "s1", domain: "app.example.com", path: "/", httpOnly: true, secure: true }],
    });
    expect(results).toEqual([expect.objectContaining({ ok: true })]);
    const { cookies } = await tool<{ cookies: Array<{ name: string; httpOnly: boolean }> }>("get_cookies", { urls: ["https://app.example.com/"] });
    expect(cookies).toContainEqual(expect.objectContaining({ name: "sid", httpOnly: true }));
    expect((await tool<{ removed: number }>("clear_cookies", { name: "sid" })).removed).toBeGreaterThan(0);
  });
});

describe("the frame flow on the fake engine", () => {
  it("lists the challenge frame and acts inside it with the frame box added", async () => {
    await tool("navigate", { url: "https://shop.example.com/frames" });
    const { frames } = await tool<{ frames: FrameInfo[] }>("list_frames");
    const challenge = frames.find((frame) => frame.url.includes("sitekey="))!;
    expect(challenge.isOOPIF).toBe(true);
    const query = await tool<{ box: { x: number; y: number } }>("locator_query", { selector: "text=Select all images", frameId: challenge.frameId });
    expect(query.box.x).toBeGreaterThanOrEqual(challenge.box!.x);
    expect(query.box.y).toBeGreaterThanOrEqual(challenge.box!.y);
    await tool("locator_check", { selector: 'role=checkbox[name="I am human"]', frameId: challenge.frameId });
    expect(await tool("locator_query", { selector: 'role=checkbox[name="I am human"]', frameId: challenge.frameId })).toMatchObject({ checked: true });
    const shot = await dispatcher.run("locator_screenshot", { selector: 'role=button[name="Verify"]', frameId: challenge.frameId });
    expect(shot.content[0]).toMatchObject({ type: "image" });
    const html = await tool<{ url: string }>("page_content", { frameId: challenge.frameId });
    expect(html.url).toBe(challenge.url);
    const { events } = await tool<{ events: Array<{ kind: string }> }>("frame_events");
    expect(events.map((event) => event.kind)).toContain("attached");
    expect(await failure("locator_query", { selector: "body", frameId: "f999" })).toMatch(/^no_such_frame: /);
  });
});

describe("the upload flow on the fake engine", () => {
  let dir: string;
  let photo: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-parity-"));
    photo = join(dir, "photo.png");
    await writeFile(photo, "png");
    await tool("navigate", { url: "https://shop.example.com/upload" });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("uploads through the visible opener and refuses a hidden input with no box and no label", async () => {
    expect(await tool("locator_set_input_files", { selector: 'role=button[name="Add photos"]', paths: [photo] })).toEqual({ ok: true, count: 1 });
    expect(await failure("locator_set_input_files", { selector: "[data-ref=e6]", paths: [photo] })).toContain(
      "pass the locator of the visible control that opens the file chooser",
    );
  });
});
