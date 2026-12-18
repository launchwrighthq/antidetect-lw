// The typed robot tools over a tool runner: the arguments each method sends,
// the result shapes it reads, and the failures it maps or passes up.

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { LINK_READ_SCRIPT, PAGE_READ_SCRIPT, parseLinkRead, parsePageRead, RobotReadError } from "../../src/warmup/linkRead.ts";
import { createRobotTools, toolErrorCode, type ToolRunner } from "../../src/warmup/robotTools.ts";

class CodedError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function recorder(answer: (name: string, args: Record<string, unknown>) => unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const run: ToolRunner = async (name, args) => {
    calls.push({ name, args });
    return answer(name, args);
  };
  return { calls, tools: createRobotTools(run) };
}

describe("robot tools", () => {
  it("sends the contract arguments of each gesture", async () => {
    const { calls, tools } = recorder(() => ({ ok: true }));
    await tools.clickAt(10.5, 20);
    await tools.click("e4");
    await tools.type("q", "wetter");
    await tools.pressEnter("q");
    await tools.scroll(-300);
    await tools.mouseMove(5, 6);
    await tools.closeTab("t2");
    expect(calls).toEqual([
      { name: "click_at", args: { x: 10.5, y: 20 } },
      { name: "click", args: { ref: "e4" } },
      { name: "type", args: { ref: "q", text: "wetter" } },
      { name: "press_key", args: { ref: "q", key: "Enter" } },
      { name: "scroll", args: { deltaX: 0, deltaY: -300 } },
      { name: "mouse_move", args: { x: 5, y: 6 } },
      { name: "close_tab", args: { tab: "t2" } },
    ]);
  });

  it("reads frames, tabs, the load state and the cookie count", async () => {
    const { calls, tools } = recorder((name) => {
      if (name === "list_frames") return { frames: [{ frameId: "main" }] };
      if (name === "list_tabs") return { tabs: [{ id: "t1", default: true }] };
      if (name === "get_cookies") return { cookies: [{ name: "a" }, { name: "b" }] };
      return { navigationCount: 3, url: "https://a.example/", phase: "load", idle: true };
    });
    expect((await tools.listFrames())[0]?.frameId).toBe("main");
    expect((await tools.listTabs())[0]?.id).toBe("t1");
    expect(await tools.cookieCount()).toBe(2);
    expect((await tools.waitForLoadState("domcontentloaded", 4, 15000)).navigationCount).toBe(3);
    expect(calls.at(-1)).toEqual({ name: "wait_for_load_state", args: { state: "domcontentloaded", minNavigationCount: 4, timeoutMs: 15000 } });
  });

  it("navigates to the DOM-ready state and returns the committed url", async () => {
    const { calls, tools } = recorder(() => ({ url: "https://www.news.example/", status: 200 }));
    expect(await tools.navigate("https://news.example/")).toEqual({ url: "https://www.news.example/", status: 200 });
    expect(calls[0]).toEqual({ name: "navigate", args: { url: "https://news.example/", waitUntil: "domcontentloaded" } });
  });

  it("answers false when locator_click finds no match in time, and passes other failures up", async () => {
    const timeout = recorder(() => {
      throw new CodedError("timeout", "locator_click: timed out after 0ms");
    });
    expect(await timeout.tools.locatorClick('role=button[name="Accept all"]', "f2", 0)).toBe(false);
    expect(timeout.calls[0]?.args).toEqual({ selector: 'role=button[name="Accept all"]', frameId: "f2", timeoutMs: 0 });
    const gone = recorder(() => {
      throw new CodedError("no_such_frame", "no frame f2");
    });
    await expect(gone.tools.locatorClick('role=button[name="x"]', "f2", 0)).rejects.toMatchObject({ code: "no_such_frame" });
  });

  it("fails a robot read that the page answers with an error or a wrong shape", async () => {
    const failed = recorder(() => ({ kind: "script", world: "isolated", ok: false, error: "TypeError" }));
    await expect(failed.tools.readLinks()).rejects.toThrow(RobotReadError);
    const wrong = recorder(() => ({ kind: "script", world: "isolated", ok: true, json: { url: "x", viewport: { width: 1, height: 1 }, links: [{ href: 3 }] } }));
    await expect(wrong.tools.readLinks()).rejects.toThrow(/links\[0\]\.href/);
    expect(() => parseLinkRead(null)).toThrow(RobotReadError);
  });

  it("decodes the screenshot to PNG bytes", async () => {
    const { tools } = recorder(() => ({ pngBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64") }));
    expect([...(await tools.screenshot())]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("runs the two fixed scripts over a stub DOM and parses their results", () => {
    const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, top: y, left: x, bottom: y + height, right: x + width });
    const anchor = (href: string, box: ReturnType<typeof rect>, target = "", hidden = false) => ({
      href,
      target,
      innerText: "  Ein   Artikel ",
      hidden,
      getAttribute: () => null,
      getBoundingClientRect: () => box,
    });
    const anchors = [anchor("https://a.example/1", rect(10, 10, 100, 20)), anchor("https://a.example/2", rect(10, 900, 100, 20)), anchor("https://a.example/3", rect(10, 50, 100, 20), "_blank", true)];
    const password = { hidden: false, getBoundingClientRect: () => rect(10, 10, 100, 20) };
    const paragraph = { hidden: false, getBoundingClientRect: () => rect(20, 100, 400, 60) };
    const context = {
      window: { innerWidth: 1280, innerHeight: 720 },
      location: { href: "https://a.example/" },
      document: {
        title: "Seite",
        querySelectorAll: (selector: string) => (selector === "a[href]" ? anchors : selector.startsWith("input") ? [password] : [paragraph]),
      },
      getComputedStyle: (element: { hidden: boolean }) => ({ visibility: element.hidden ? "hidden" : "visible", display: "inline", opacity: "1" }),
    };
    const links = parseLinkRead(runInNewContext(LINK_READ_SCRIPT, context));
    expect(links.links).toEqual([{ href: "https://a.example/1", text: "Ein Artikel", target: "", box: { x: 10, y: 10, width: 100, height: 20 } }]);
    const page = parsePageRead(runInNewContext(PAGE_READ_SCRIPT, context));
    expect(page).toEqual({ url: "https://a.example/", title: "Seite", viewport: { width: 1280, height: 720 }, passwordInput: true, textBlocks: [{ x: 20, y: 100, width: 400, height: 60 }] });
  });

  it("reads the code of a coded failure only", () => {
    expect(toolErrorCode(new CodedError("timeout", "x"))).toBe("timeout");
    expect(toolErrorCode(new Error("x"))).toBeUndefined();
    expect(toolErrorCode("timeout")).toBeUndefined();
  });
});
