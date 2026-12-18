// The locator tools of browser-client spec 2.4 (D4) on a live jsdom document.
// The selector script resolves every selector kind in the page, in a shadow
// root and in a child frame; each action sends a human gesture at the box in
// top-level viewport pixels.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createToolDispatcher, ToolArgumentError } from "../src/index.ts";
import { singleResolver } from "./fakeController.ts";
import { DOM_TAB, domController, engineCalls, type DomController } from "./domController.ts";

const PAGE = `
  <h1 data-box="16 16 320 32">Welcome back</h1>
  <label for="email" data-box="16 60 100 20">Email address</label>
  <input id="email" name="email" placeholder="you@example.com" value="old@example.com" data-box="16 84 320 40">
  <input type="hidden" name="token" value="t0k3n">
  <button id="next" data-box="16 140 120 40">Next step</button>
  <button id="back" data-box="150 140 120 40" data-kind="nav">Back</button>
  <div role="button" aria-label="Close dialog" data-box="300 16 24 24">x</div>
  <ul><li data-box="16 200 200 20">Apple</li><li data-box="16 220 200 20">Banana <b>ripe</b></li></ul>
  <input id="terms" type="checkbox" data-box="16 260 20 20"><label for="terms" data-box="40 260 200 20">I accept</label>
  <input id="news" type="checkbox" style="visibility:hidden"><label for="news" data-box="16 290 200 20">Newsletter</label>
  <select id="country" data-box="16 320 200 30">
    <option value="fr">France</option><option value="de" disabled>Germany</option><option value="it">Italy</option>
  </select>
  <button id="upload" data-opens-chooser data-box="16 360 120 40">Add photo</button>
  <div id="slider" data-box="16 420 30 30"></div><div id="track-end" data-box="400 420 30 30"></div>
  <div id="host" data-box="16 470 200 40"></div>
  <button id="far" data-box="16 1500 120 40">Far below</button>
  <button id="quoted" data-box="150 360 120 40">Connexion à "maintenant"</button>
  <input id="avatar" type="file" style="visibility:hidden"><label for="avatar" data-box="300 360 120 40">Choose avatar</label>
  <input id="raw-file" type="file" style="display:none">
  <label data-box="16 520 300 20"><span><input id="ra-a" type="checkbox" data-box="19 535 13 13"></span>Row A</label>
  <label data-box="16 540 300 20"><span><input id="ra-b" type="checkbox" data-box="19 555 13 13"></span>Row B</label>
`;

const FRAME = `<button id="inner" data-box="10 20 100 30">Verify</button>`;

function controller(platform = "Windows"): DomController {
  const dom = domController(PAGE, [{ frameId: "f2", box: { x: 400, y: 100, width: 300, height: 200 }, html: FRAME }], platform);
  dom.main.eval(`document.querySelector("#host").attachShadow({ mode: "open" }).innerHTML = '<button data-box="20 475 100 30">Shadow button</button>'`);
  return dom;
}

async function run(dom: DomController, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return createToolDispatcher(singleResolver(dom)).run(name, args);
}

async function query(dom: DomController, args: Record<string, unknown>) {
  return (await run(dom, "locator_query", args)).structuredContent as Record<string, unknown>;
}

function errorText(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function lastPoint(dom: DomController): Record<string, number | string> {
  return engineCalls(dom, "pointAt").at(-1) as Record<string, number | string>;
}

function inside(point: Record<string, number | string>, box: { x: number; y: number; width: number; height: number }): boolean {
  const x = point["x"] as number;
  const y = point["y"] as number;
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

describe("locator selector kinds", () => {
  it.each([
    ["button#next", "Next step"],
    ["css=#back", "Back"],
    ["text=next STEP", "Next step"],
    ['text="Back"', "Back"],
    ['role=button[name="close"]', "x"],
    ['role=button[name="Next step" s]', "Next step"],
    ["label=email address", ""],
    ["placeholder=you@example", ""],
    ["xpath=//button[@data-kind='nav']", "Back"],
    ["//h1", "Welcome back"],
    ["text=Shadow button", "Shadow button"],
    ["#host button", ""],
    ['role=button[name="Connexion à \\"maintenant\\"" s]', 'Connexion à "maintenant"'],
    ['text="Connexion \\u00e0 \\"maintenant\\""', 'Connexion à "maintenant"'],
  ])("%s finds its element", async (selector, text) => {
    const result = await query(controller(), { selector });
    if (selector === "#host button") {
      expect(result["count"]).toBe(0);
      return;
    }
    expect(result["count"], selector).toBeGreaterThan(0);
    expect(result["text"]).toBe(text);
  });

  it("text= keeps the smallest element and has, hasText and nth narrow the match", async () => {
    const dom = controller();
    expect(await query(dom, { selector: "text=ripe" })).toMatchObject({ count: 1, text: "ripe" });
    expect(await query(dom, { selector: "li", hasText: "banana" })).toMatchObject({ count: 1, text: "Banana ripe" });
    expect(await query(dom, { selector: "li", has: "b" })).toMatchObject({ count: 1 });
    expect(await query(dom, { selector: "li", nth: -1 })).toMatchObject({ count: 2, text: "Banana ripe" });
    expect(await query(dom, { selector: "li", nth: 5 })).toEqual({ count: 2 });
    expect(await query(dom, { selector: 'role=button[name="Next" s]' })).toEqual({ count: 0 });
  });

  it("query reads value, checked, box, attribute and a hidden input, with no wait", async () => {
    const dom = controller();
    expect(await query(dom, { selector: "#email", attribute: "name" })).toMatchObject({
      count: 1,
      visible: true,
      value: "old@example.com",
      box: { x: 16, y: 84, width: 320, height: 40 },
      attribute: "email",
    });
    expect(await query(dom, { selector: "#email", attribute: "data-none" })).toMatchObject({ attribute: null });
    expect(await query(dom, { selector: "input[name=token]" })).toMatchObject({ visible: false, value: "t0k3n" });
    expect(await query(dom, { selector: "#terms" })).toMatchObject({ checked: false });
  });

  it("refuses a bad selector with an argument error before any wait", async () => {
    const dom = controller();
    const result = await createToolDispatcher(singleResolver(dom)).call("locator_click", { selector: "button[", timeoutMs: 5000 });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toMatch(/^invalid selector button\[/);
    const role = await createToolDispatcher(singleResolver(dom)).call("locator_query", { selector: "role=button[label=x]" });
    expect(errorText(role)).toContain("role= takes a role");
  });

  it("reads and clicks inside a frame, with the frame box added to the element box", async () => {
    const dom = controller();
    expect(await query(dom, { selector: "text=Verify", frameId: "f2" })).toMatchObject({
      count: 1,
      box: { x: 410, y: 120, width: 100, height: 30 },
    });
    await run(dom, "locator_click", { selector: "#inner", frameId: "f2" });
    expect(inside(lastPoint(dom), { x: 410, y: 120, width: 100, height: 30 })).toBe(true);
    const unknown = await createToolDispatcher(singleResolver(dom)).call("locator_query", { selector: "#inner", frameId: "f9" });
    expect(errorText(unknown)).toMatch(/^no_such_frame: /);
  });
});

describe("locator actions", () => {
  let dir: string;
  let photo: string;

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "antidetect-locator-")));
    photo = join(dir, "selfie.jpg");
    await writeFile(photo, "jpg");
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("click, dblclick and hover aim inside the box; position and button pass through", async () => {
    const dom = controller();
    expect((await run(dom, "locator_click", { selector: "#next" })).structuredContent).toEqual({ ok: true, count: 1 });
    expect(lastPoint(dom)).toMatchObject({ kind: "click", button: "left" });
    expect(inside(lastPoint(dom), { x: 16, y: 140, width: 120, height: 40 })).toBe(true);
    await run(dom, "locator_click", { selector: "#next", position: { x: 5, y: 6 }, button: "right" });
    expect(lastPoint(dom)).toEqual({ kind: "click", x: 21, y: 146, button: "right", tab: DOM_TAB });
    await run(dom, "locator_dblclick", { selector: "#back" });
    expect(lastPoint(dom)).toMatchObject({ kind: "doubleClick" });
    await run(dom, "locator_hover", { selector: "#back" });
    expect(lastPoint(dom)).toMatchObject({ kind: "move" });
  });

  it("scrolls a far element into view with a human wheel before the click", async () => {
    const dom = controller();
    await run(dom, "locator_click", { selector: "#far" });
    const [scroll] = engineCalls(dom, "scroll") as Array<{ deltaY: number; humanInput: boolean }>;
    expect(scroll!.humanInput).toBe(true);
    expect(scroll!.deltaY).toBeGreaterThan(0);
    const point = lastPoint(dom);
    expect(point["y"]).toBeGreaterThan(0);
    expect(point["y"]).toBeLessThan(720);
  });

  it("fill clicks, selects the old value with Control+A, deletes it and types the new one", async () => {
    const dom = controller();
    await run(dom, "locator_fill", { selector: "label=Email address", text: "new@example.com" });
    expect(dom.main.document.querySelector("#email")!.value).toBe("new@example.com");
    const sent = dom.calls.filter((call) => call.method === "pointAt" || call.method === "keyboard").map((call) => call.method);
    expect(sent).toEqual(["pointAt", "keyboard", "keyboard", "keyboard"]);
    expect(engineCalls(dom, "keyboard")).toEqual([
      { kind: "press", key: "a", modifiers: ["Control"], tab: DOM_TAB },
      { kind: "press", key: "Backspace", tab: DOM_TAB },
      { kind: "type", text: "new@example.com", tab: DOM_TAB },
    ]);
  });

  it("fill selects with Meta+A on a macOS device, and an empty field gets no select and no Backspace", async () => {
    const mac = controller("macOS");
    await run(mac, "locator_fill", { selector: "#email", text: "" });
    expect(mac.main.document.querySelector("#email")!.value).toBe("");
    expect(engineCalls(mac, "keyboard")).toEqual([
      { kind: "press", key: "a", modifiers: ["Meta"], tab: DOM_TAB },
      { kind: "press", key: "Backspace", tab: DOM_TAB },
    ]);
    await run(mac, "locator_fill", { selector: "#email", text: "x" });
    expect(engineCalls(mac, "keyboard").at(-1)).toEqual({ kind: "type", text: "x", tab: DOM_TAB });
    expect(engineCalls(mac, "keyboard")).toHaveLength(3);
  });

  it("click, dblclick and drag_to pass modifiers; press splits a chord (spec 2.2, 2.3)", async () => {
    const dom = controller();
    await run(dom, "locator_click", { selector: "#next", modifiers: ["Control"] });
    expect(lastPoint(dom)).toMatchObject({ kind: "click", modifiers: ["Control"] });
    await run(dom, "locator_dblclick", { selector: "#back", modifiers: ["Shift", "Alt"] });
    expect(lastPoint(dom)).toMatchObject({ kind: "doubleClick", modifiers: ["Shift", "Alt"] });
    await run(dom, "locator_drag_to", { selector: "#slider", deltaX: 50, modifiers: ["Meta"] });
    expect(lastPoint(dom)).toMatchObject({ kind: "drag", modifiers: ["Meta"] });
    await run(dom, "locator_click", { selector: "#next", modifiers: [] });
    expect(lastPoint(dom)).not.toHaveProperty("modifiers");
    await run(dom, "locator_press", { selector: "#email", key: "Control+a" });
    expect(engineCalls(dom, "keyboard").at(-1)).toEqual({ kind: "press", key: "a", modifiers: ["Control"], tab: DOM_TAB });
    const both = await createToolDispatcher(singleResolver(dom)).call("locator_press", { selector: "#email", key: "Shift+Tab", modifiers: ["Alt"] });
    expect(errorText(both)).toContain("not both");
    const repeated = await createToolDispatcher(singleResolver(dom)).call("locator_click", { selector: "#next", modifiers: ["Alt", "Alt"] });
    expect(errorText(repeated)).toContain("each key once");
  });

  it("hold presses inside the match box of a cross-origin frame for the duration asked (spec 2.6)", async () => {
    const dom = controller();
    const result = await run(dom, "locator_hold", { selector: "#inner", frameId: "f2", durationMs: 120000 });
    expect(result.structuredContent).toEqual({ ok: true, count: 1 });
    const holds = engineCalls(dom, "pointAt") as Array<Record<string, number | string>>;
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ kind: "hold", button: "left", durationMs: 120000 });
    // #inner sits at 10 20 100 30 inside the frame at 400 100.
    expect(inside(holds[0]!, { x: 410, y: 120, width: 100, height: 30 })).toBe(true);
    await run(dom, "locator_hold", { selector: "#next", durationMs: 1, position: { x: 4, y: 5 } });
    expect(lastPoint(dom)).toEqual({ kind: "hold", x: 20, y: 145, button: "left", durationMs: 1, tab: DOM_TAB });
    const short = await createToolDispatcher(singleResolver(dom)).call("locator_hold", { selector: "#next", durationMs: 0 });
    expect(errorText(short)).toBe("durationMs must be a number of 1 or more; got 0");
    const missing = await createToolDispatcher(singleResolver(dom)).call("locator_hold", { selector: "#next" });
    expect(errorText(missing)).toBe("durationMs must be a number");
    expect(engineCalls(dom, "pointAt")).toHaveLength(2);
  });

  it("type and press click to focus only when the element lacks focus", async () => {
    const dom = controller();
    await run(dom, "locator_type", { selector: "#email", text: "!" });
    await run(dom, "locator_press", { selector: "#email", key: "a" });
    expect(engineCalls(dom, "pointAt")).toHaveLength(1);
    expect(dom.main.document.querySelector("#email")!.value).toBe("old@example.com!a");
  });

  it("focus and blur run in the isolated world with no gesture", async () => {
    const dom = controller();
    await run(dom, "locator_focus", { selector: "#email" });
    expect(dom.main.document.activeElement?.id).toBe("email");
    await run(dom, "locator_blur", { selector: "#email" });
    expect(dom.main.document.activeElement?.id).not.toBe("email");
    expect(engineCalls(dom, "pointAt")).toEqual([]);
  });

  it("check clicks the box, or the label of a hidden box, and does nothing in the wanted state", async () => {
    const dom = controller();
    await run(dom, "locator_check", { selector: "#terms" });
    expect(dom.main.document.querySelector("#terms")!.checked).toBe(true);
    expect(inside(lastPoint(dom), { x: 16, y: 260, width: 20, height: 20 })).toBe(true);
    await run(dom, "locator_check", { selector: "#terms" });
    expect(engineCalls(dom, "pointAt")).toHaveLength(1);
    await run(dom, "locator_check", { selector: "#news" });
    expect(dom.main.document.querySelector("#news")!.checked).toBe(true);
    expect(inside(lastPoint(dom), { x: 16, y: 290, width: 200, height: 20 })).toBe(true);
    await run(dom, "locator_uncheck", { selector: "#terms" });
    expect(dom.main.document.querySelector("#terms")!.checked).toBe(false);
  });

  it("click and check aim at the label when the box centre hits another element, as a react-aria checkbox", async () => {
    const dom = controller();
    const checked = (id: string) => dom.main.document.querySelector(id)!.checked;
    await run(dom, "locator_click", { selector: 'role=checkbox[name="Row A"]' });
    expect(inside(lastPoint(dom), { x: 16, y: 520, width: 300, height: 20 })).toBe(true);
    expect([checked("#ra-a"), checked("#ra-b")]).toEqual([true, false]);
    await run(dom, "locator_uncheck", { selector: "#ra-a" });
    expect(inside(lastPoint(dom), { x: 16, y: 520, width: 300, height: 20 })).toBe(true);
    expect([checked("#ra-a"), checked("#ra-b")]).toEqual([false, false]);
  });

  it("select_option focuses the select and presses arrow keys to the option", async () => {
    const dom = controller();
    await run(dom, "locator_select_option", { selector: "#country", value: "it" });
    expect(dom.main.document.querySelector("#country")!.value).toBe("it");
    expect(engineCalls(dom, "keyboard")).toEqual([{ kind: "press", key: "ArrowDown", tab: DOM_TAB }]);
    expect(engineCalls(dom, "pointAt")).toEqual([]);
    await run(dom, "locator_select_option", { selector: "#country", label: "France" });
    expect(dom.main.document.querySelector("#country")!.value).toBe("fr");
    const disabled = await createToolDispatcher(singleResolver(dom)).call("locator_select_option", { selector: "#country", value: "de" });
    expect(errorText(disabled)).toContain("option de is disabled");
    const missing = await createToolDispatcher(singleResolver(dom)).call("locator_select_option", { selector: "#country", value: "es", timeoutMs: 50 });
    expect(errorText(missing)).toMatch(/^timeout: /);
  });

  it("select_option refuses a field that is not a select at once and names fill then click", async () => {
    const dom = controller();
    const result = await createToolDispatcher(singleResolver(dom)).call("locator_select_option", { selector: "#email", value: "x" });
    expect(errorText(result)).toContain("is not a <select>");
    expect(errorText(result)).toContain('locator_click the option by role "option"');
    expect(engineCalls(dom, "keyboard")).toEqual([]);
  });

  it("set_input_files arms the chooser and clicks the opener box", async () => {
    const dom = controller();
    const result = await run(dom, "locator_set_input_files", { selector: "text=Add photo", paths: [photo] });
    expect(result.structuredContent).toEqual({ ok: true, count: 1 });
    expect(engineCalls(dom, "armFileChooser")).toEqual([{ paths: [photo], tab: DOM_TAB }]);
    expect(inside(lastPoint(dom), { x: 16, y: 360, width: 120, height: 40 })).toBe(true);
    const none = await createToolDispatcher(singleResolver(dom)).call("locator_set_input_files", { selector: "#next", paths: [photo] });
    expect(errorText(none)).toMatch(/^file_chooser_not_opened: /);
  });

  it("set_input_files on a hidden file input clicks its label, and fails with no box and no label", async () => {
    const dom = controller();
    const result = await run(dom, "locator_set_input_files", { selector: "#avatar", paths: [photo] });
    expect(result.structuredContent).toEqual({ ok: true, count: 1 });
    expect(inside(lastPoint(dom), { x: 300, y: 360, width: 120, height: 40 })).toBe(true);
    const bare = run(dom, "locator_set_input_files", { selector: "#raw-file", paths: [photo] });
    await expect(bare).rejects.toBeInstanceOf(ToolArgumentError);
    await expect(bare).rejects.toThrow(/^#raw-file \(match 0\) has no visible box and no visible label .*pass the locator of the visible control/);
    expect(engineCalls(dom, "armFileChooser")).toHaveLength(1);
  });

  it("drag_to presses on the source and releases on the target or at an offset", async () => {
    const dom = controller();
    await run(dom, "locator_drag_to", { selector: "#slider", targetSelector: "#track-end" });
    const drag = lastPoint(dom);
    expect(drag["kind"]).toBe("drag");
    expect(inside(drag, { x: 16, y: 420, width: 30, height: 30 })).toBe(true);
    expect(inside({ x: drag["toX"]!, y: drag["toY"]! }, { x: 400, y: 420, width: 30, height: 30 })).toBe(true);
    await run(dom, "locator_drag_to", { selector: "#slider", deltaX: 120 });
    const by = lastPoint(dom);
    expect((by["toX"] as number) - (by["x"] as number)).toBeCloseTo(120, 6);
    expect(by["toY"]).toBe(by["y"]);
    const both = await createToolDispatcher(singleResolver(dom)).call("locator_drag_to", { selector: "#slider", targetSelector: "#next", deltaX: 3 });
    expect(errorText(both)).toContain("not both");
  });

  it("screenshot clips the viewport shot to the element box", async () => {
    const dom = controller();
    const result = await run(dom, "locator_screenshot", { selector: "#inner", frameId: "f2" });
    expect(result.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(engineCalls(dom, "screenshot")).toEqual([{ clip: { x: 410, y: 120, width: 100, height: 30 }, tab: DOM_TAB }]);
  });

  it("wait_for reaches each state and a miss fails with timeout", async () => {
    const dom = controller();
    expect((await run(dom, "locator_wait_for", { selector: "#next" })).structuredContent).toEqual({ ok: true, count: 1 });
    expect((await run(dom, "locator_wait_for", { selector: "input[name=token]", state: "hidden" })).structuredContent).toEqual({ ok: true, count: 1 });
    expect((await run(dom, "locator_wait_for", { selector: "#gone", state: "detached" })).structuredContent).toEqual({ ok: true, count: 0 });
    await expect(run(dom, "locator_wait_for", { selector: "#gone", timeoutMs: 50 })).rejects.toMatchObject({ code: "timeout" });
    await expect(run(dom, "locator_click", { selector: "input[name=token]", timeoutMs: 50 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("evaluate calls the function with the element and the argument", async () => {
    const dom = controller();
    const ok = await run(dom, "locator_evaluate", { selector: "#email", script: "(el, arg) => el.id + arg", arg: "-x" });
    expect(ok.structuredContent).toEqual({ ok: true, json: "email-x" });
    const failed = await run(dom, "locator_evaluate", { selector: "#email", script: "(el) => el.nope.deeper" });
    expect(failed.structuredContent).toMatchObject({ ok: false });
  });
});
