// The engine call sequence of set_input_files, drop_files, get_cookies and
// evaluate (agent-control spec 2.4, 2.6, 2.11, 2.12), read from a controller
// that records each call.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { FileChooserOutcome } from "@antidetect/contracts";
import { createToolDispatcher, type ToolDispatcher } from "../src/index.ts";
import { singleResolver } from "./fakeController.ts";
import { DEFAULT_TAB, RESOLVE_DEFAULT_TAB, scriptedController, type ScriptedController } from "./scriptedController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

const OK = { ok: true } as const;

describe("file and cookie tools", () => {
  let dir: string;
  let photo: string;
  let video: string;
  let link: string;

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "antidetect-files-")));
    photo = join(dir, "photo.png");
    video = join(dir, "clip.mp4");
    link = join(dir, "latest.png");
    await writeFile(photo, "png");
    await writeFile(video, "mp4");
    await symlink(photo, link);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function uploadController(outcome: FileChooserOutcome, click: () => typeof OK = () => OK): ScriptedController {
    return scriptedController({
      armFileChooser: () => OK,
      click,
      fileChooserOutcome: () => outcome,
    });
  }

  function dispatch(controller: ScriptedController): ToolDispatcher {
    return createToolDispatcher(singleResolver(controller));
  }

  it("set_input_files arms the real paths, clicks with humanInput, then waits the default 5000ms", async () => {
    const files = [
      { name: "photo.png", size: 3 },
      { name: "clip.mp4", size: 3 },
    ];
    const controller = uploadController({ state: "consumed", files });
    const result = await dispatch(controller).call("set_input_files", { ref: "e5", paths: [link, video] });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ ok: true, files });
    expect(controller.calls).toEqual([
      RESOLVE_DEFAULT_TAB,
      { method: "armFileChooser", params: { paths: [photo, video], tab: DEFAULT_TAB } },
      { method: "click", params: { ref: "e5", humanInput: true, tab: DEFAULT_TAB } },
      { method: "fileChooserOutcome", params: { waitMs: 5000, tab: DEFAULT_TAB } },
    ]);
  });

  it("set_input_files waits timeoutMs for the chooser", async () => {
    const controller = uploadController({ state: "consumed", files: [] });
    await dispatch(controller).call("set_input_files", { ref: "e5", paths: [photo], timeoutMs: 1200 });
    expect(controller.calls.at(-1)).toEqual({ method: "fileChooserOutcome", params: { waitMs: 1200, tab: DEFAULT_TAB } });
  });

  it("set_input_files reports a refused chooser with its code", async () => {
    const controller = uploadController({ state: "refused", code: "multiple_not_allowed" });
    const result = await dispatch(controller).call("set_input_files", { ref: "e5", paths: [photo, video] });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^multiple_not_allowed: /);
  });

  it("set_input_files reports an expired slot as file_chooser_not_opened", async () => {
    const controller = uploadController({ state: "expired" });
    const result = await dispatch(controller).call("set_input_files", { ref: "e5", paths: [photo], timeoutMs: 10 });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^file_chooser_not_opened: /);
  });

  it("set_input_files clears the slot with waitMs 0 and returns the click error", async () => {
    const clickError = Object.assign(new Error("no element e9"), { code: "no_such_ref" });
    const controller = uploadController({ state: "expired" }, () => {
      throw clickError;
    });
    const result = await dispatch(controller).call("set_input_files", { ref: "e9", paths: [photo] });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("no_such_ref: no element e9");
    expect(controller.calls.map((call) => call.method)).toEqual(["listTabs", "armFileChooser", "click", "fileChooserOutcome"]);
    expect(controller.calls.at(-1)?.params).toEqual({ waitMs: 0, tab: DEFAULT_TAB });
  });

  it("drop_files sends the real paths and an empty path for the core to plan", async () => {
    const controller = scriptedController({ dropFiles: () => OK });
    const result = await dispatch(controller).call("drop_files", { ref: "e6", paths: [link] });
    expect(result.structuredContent).toEqual({ ok: true });
    expect(controller.calls).toEqual([
      RESOLVE_DEFAULT_TAB,
      { method: "dropFiles", params: { ref: "e6", paths: [photo], path: [], tab: DEFAULT_TAB } },
    ]);
  });

  it("drop_files keeps the engine's drop_rejected code", async () => {
    const controller = scriptedController({
      dropFiles: () => {
        throw Object.assign(new Error("the target did not accept the drop"), { code: "drop_rejected" });
      },
    });
    const result = await dispatch(controller).call("drop_files", { ref: "e6", paths: [photo] });
    expect(text(result)).toBe("drop_rejected: the target did not accept the drop");
  });

  it("get_cookies passes urls through, and sends none when omitted", async () => {
    const cookie = {
      name: "sid",
      value: "fake",
      domain: "example.com",
      path: "/",
      expires: -1,
      httpOnly: true,
      secure: true,
      sameSite: "Lax" as const,
    };
    const controller = scriptedController({ getCookies: () => ({ cookies: [cookie] }) });
    const withUrls = await dispatch(controller).call("get_cookies", { urls: ["https://example.com/"] });
    expect(withUrls.structuredContent).toEqual({ cookies: [cookie] });
    await dispatch(controller).call("get_cookies", {});
    expect(controller.calls.map((call) => call.params)).toEqual([{ urls: ["https://example.com/"] }, {}]);
  });

  it("get_cookies refuses urls that are not strings", async () => {
    const controller = scriptedController({});
    const result = await dispatch(controller).call("get_cookies", { urls: [1] });
    expect(text(result)).toBe("urls must be an array of strings");
    expect(controller.calls).toEqual([]);
  });

  it("evaluate passes world through and leaves it out by default", async () => {
    const controller = scriptedController({
      evaluate: (params) => ({ kind: "script", world: params.world ?? "isolated", ok: true, json: 1 }),
    });
    const main = await dispatch(controller).call("evaluate", { script: "window.app", world: "main" });
    expect(main.structuredContent).toMatchObject({ world: "main" });
    await dispatch(controller).call("evaluate", { script: "1" });
    expect(controller.calls.filter((call) => call.method === "evaluate").map((call) => call.params)).toEqual([
      { script: "window.app", world: "main", tab: DEFAULT_TAB },
      { script: "1", tab: DEFAULT_TAB },
    ]);
  });

  it("evaluate refuses an unknown world", async () => {
    const controller = scriptedController({});
    const result = await dispatch(controller).call("evaluate", { script: "1", world: "page" });
    expect(text(result)).toBe("world must be one of isolated, main");
  });
});
