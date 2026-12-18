import { describe, expect, it } from "vitest";
import type {
  EngineMethod,
  EngineParams,
  EngineResult,
  EvaluateResult,
  Snapshot,
  SnapshotElement,
} from "@antidetect/contracts";
import { AutomationClient, nearestEdgePoint } from "../src/automationClient.ts";
import { EngineCallError } from "../src/errors.ts";
import type { EngineClient } from "../src/ipcClient.ts";
import { EngineInputInjector } from "../src/input/engineInputInjector.ts";
import { EngineInputInjector as ExportedInjector } from "../src/index.ts";
import { mulberry32 } from "./helpers.ts";

interface Call {
  method: EngineMethod;
  params: unknown;
}

function element(ref: string, x: number, y: number): SnapshotElement {
  return { ref, role: "textbox", name: ref, box: { x, y, width: 100, height: 40 }, focusable: true, editable: true };
}

// A fake EngineClient that records every call and answers from a table. The
// snapshot answer names focusedRef, so a test sets which element has focus.
class RecordingClient implements EngineClient {
  readonly calls: Call[] = [];
  focusedRef: string | undefined;
  elements: SnapshotElement[] = [element("e1", 100, 100), element("e2", 700, 500)];
  // The evaluate answer, or an Error the call throws.
  evaluateAnswer: EvaluateResult | Error = { kind: "script", world: "isolated", ok: true, json: 2 };

  async call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
    this.calls.push({ method, params });
    if (method === "evaluate" && this.evaluateAnswer instanceof Error) throw this.evaluateAnswer;
    return this.answer(method) as EngineResult<M>;
  }

  async close(): Promise<void> {}

  methods(): EngineMethod[] {
    return this.calls.map((call) => call.method);
  }

  private answer(method: EngineMethod): unknown {
    switch (method) {
      case "snapshot": {
        const snapshot: Snapshot = {
          url: "https://example.com",
          title: "probe",
          tree: { ref: "root", role: "document", name: "probe", children: [] },
          elements: this.elements,
          ...(this.focusedRef === undefined ? {} : { focusedRef: this.focusedRef }),
        };
        return snapshot;
      }
      case "fileChooserOutcome":
        return { state: "consumed", files: [{ name: "a.png", size: 3 }] };
      case "getCookies":
        return { cookies: [] };
      case "evaluate":
        return this.evaluateAnswer;
      default:
        return { ok: true };
    }
  }
}

function gestureOf(call: Call | undefined) {
  if (!call || call.method !== "dispatchGesture") throw new Error(`expected a dispatchGesture call, got ${call?.method}`);
  return (call.params as EngineParams<"dispatchGesture">).gesture;
}

function setup(options: { touch?: boolean } = {}) {
  const client = new RecordingClient();
  const touch = options.touch ?? false;
  const injector = new EngineInputInjector(client, { touch });
  const automation = new AutomationClient(client, injector, {
    random: mulberry32(7),
    pointerStart: { x: 5, y: 5 },
    touch,
    viewport: { width: 1280, height: 720 },
  });
  return { client, injector, automation };
}

describe("EngineInputInjector", () => {
  it("is exported from the package index", () => {
    expect(ExportedInjector).toBe(EngineInputInjector);
  });

  it("sends each gesture in one dispatchGesture call", async () => {
    const client = new RecordingClient();
    const injector = new EngineInputInjector(client, { touch: false });
    const path = [
      { x: 1, y: 1, offsetMs: 0 },
      { x: 9, y: 9, offsetMs: 20 },
    ];
    const strokes = [{ key: "a", dwellMs: 60, flightMs: 0 }];
    const steps = [{ deltaX: 0, deltaY: 120, offsetMs: 0 }];
    await injector.pointer({ kind: "click", button: "left", path });
    await injector.keys({ strokes });
    await injector.scroll({ steps });

    expect(injector.platform).toBe("engine");
    expect(client.calls).toEqual([
      { method: "dispatchGesture", params: { gesture: { type: "pointer", touch: false, pointer: { kind: "click", button: "left", path } } } },
      { method: "dispatchGesture", params: { gesture: { type: "keys", keys: { strokes } } } },
      { method: "dispatchGesture", params: { gesture: { type: "scroll", touch: false, scroll: { steps } } } },
    ]);
  });

  it("marks pointer and scroll gestures as touch on a mobile profile", async () => {
    const client = new RecordingClient();
    const injector = new EngineInputInjector(client, { touch: true });
    await injector.pointer({ kind: "click", button: "left", path: [{ x: 3, y: 4, offsetMs: 0 }] });
    await injector.scroll({ steps: [{ deltaX: 0, deltaY: 50, offsetMs: 0 }] });
    expect(gestureOf(client.calls[0])).toMatchObject({ type: "pointer", touch: true });
    expect(gestureOf(client.calls[1])).toMatchObject({ type: "scroll", touch: true });
  });
});

describe("AutomationClient on the engine input path", () => {
  it("a human click reads the viewport and a fresh box, sends one gesture, then the click call", async () => {
    const { client, automation } = setup();
    await automation.click("e1");
    expect(client.methods()).toEqual(["evaluate", "snapshot", "dispatchGesture", "click"]);
    const gesture = gestureOf(client.calls[2]);
    if (gesture.type !== "pointer") throw new Error(`expected a pointer gesture, got ${gesture.type}`);
    expect(gesture.pointer.path.at(-1)).toMatchObject({ x: 150, y: 120 });
  });

  it("type clicks the ref first when another element has focus", async () => {
    const { client, automation } = setup();
    client.focusedRef = "e2";
    await automation.type("e1", "hi");
    expect(client.methods()).toEqual(["snapshot", "evaluate", "snapshot", "dispatchGesture", "click", "dispatchGesture", "type"]);
    expect(gestureOf(client.calls[3])).toMatchObject({ type: "pointer", pointer: { kind: "click" } });
    const keys = gestureOf(client.calls[5]);
    if (keys.type !== "keys") throw new Error(`expected a keys gesture, got ${keys.type}`);
    expect(keys.keys.strokes.map((stroke) => stroke["key"])).toEqual(["h", "i"]);
    expect(client.calls[6]!.params).toEqual({ ref: "e1", text: "hi", humanInput: true });
  });

  it("type skips the click when the ref already has focus", async () => {
    const { client, automation } = setup();
    client.focusedRef = "e1";
    await automation.type("e1", "hi");
    expect(client.methods()).toEqual(["snapshot", "dispatchGesture", "type"]);
  });

  it("press clicks first when no element has focus", async () => {
    const { client, automation } = setup();
    await automation.press("e2", "Enter");
    expect(client.methods()).toEqual(["snapshot", "evaluate", "snapshot", "dispatchGesture", "click", "dispatchGesture", "press"]);
  });

  it("a direct type reads where the ref is, sends no gesture, and turns no wheel for a shown ref", async () => {
    const { client, automation } = setup();
    client.focusedRef = "e2";
    await automation.type("e1", "hi", { humanInput: false });
    expect(client.methods()).toEqual(["evaluate", "snapshot", "type"]);
  });

  it("touch mode refuses hover and dropFiles with hover_not_supported_on_touch", async () => {
    const { client, automation } = setup({ touch: true });
    await expect(automation.hover("e1")).rejects.toMatchObject({ code: "hover_not_supported_on_touch" });
    await expect(automation.hover("e1", { humanInput: false })).rejects.toBeInstanceOf(EngineCallError);
    await expect(automation.dropFiles("e1", ["/tmp/a.png"])).rejects.toMatchObject({ code: "hover_not_supported_on_touch" });
    expect(client.calls).toEqual([]);
  });

  it("touch mode sends a click as a touch gesture", async () => {
    const { client, automation } = setup({ touch: true });
    await automation.click("e1");
    const call = client.calls.find((entry) => entry.method === "dispatchGesture");
    expect(gestureOf(call)).toMatchObject({ type: "pointer", touch: true, pointer: { kind: "click" } });
  });

  function dropOf(client: RecordingClient): EngineParams<"dropFiles"> {
    return client.calls.find((call) => call.method === "dropFiles")!.params as EngineParams<"dropFiles">;
  }

  it("dropFiles reads the real viewport in the isolated world and plans from its nearest edge", async () => {
    const { client, automation } = setup();
    client.evaluateAnswer = { kind: "script", world: "isolated", ok: true, json: [800, 600] };
    await automation.dropFiles("e2", ["/tmp/a.png", "/tmp/b.mp4"]);
    expect(client.calls[0]).toEqual({ method: "evaluate", params: { script: "[innerWidth, innerHeight]", world: "isolated" } });
    const drop = dropOf(client);
    expect(drop.ref).toBe("e2");
    expect(drop.paths).toEqual(["/tmp/a.png", "/tmp/b.mp4"]);
    // The centre of e2 is (750, 520): in the 800 x 600 viewport, the right edge (50 px) is nearest.
    expect(drop.path[0]).toMatchObject({ x: 800, y: 520 });
    expect(drop.path.at(-1)).toMatchObject({ x: 750, y: 520 });
    expect(drop.path.length).toBeGreaterThan(2);
    expect(client.methods()).not.toContain("dispatchGesture");
  });

  it("dropFiles falls back to the viewport option when the page answer is not a size", async () => {
    const { client, automation } = setup();
    client.evaluateAnswer = { kind: "script", world: "isolated", ok: false, error: "no frame" };
    await automation.dropFiles("e1", ["/tmp/a.png"]);
    // The centre of e1 is (150, 120): in the 1280 x 720 fallback, the top edge (120 px) is nearest.
    expect(dropOf(client).path[0]).toMatchObject({ x: 150, y: 0 });
    expect(dropOf(client).path.at(-1)).toMatchObject({ x: 150, y: 120 });
  });

  it("dropFiles passes an engine fault up and sends no drop", async () => {
    const { client, automation } = setup();
    client.evaluateAnswer = new EngineCallError("not_launched", "no session");
    await expect(automation.dropFiles("e1", ["/tmp/a.png"])).rejects.toThrow(/no session/);
    expect(client.methods()).not.toContain("dropFiles");
  });

  it("dropFiles fails loudly with no page viewport and no viewport option", async () => {
    const client = new RecordingClient();
    client.evaluateAnswer = { kind: "script", world: "isolated", ok: true, json: null };
    const automation = new AutomationClient(client, new EngineInputInjector(client, { touch: false }));
    await expect(automation.dropFiles("e1", ["/tmp/a.png"])).rejects.toThrow(
      /cannot read the viewport size \(the page returned null\) and has no viewport option/,
    );
    expect(client.methods()).not.toContain("dropFiles");
  });

  it("dropFiles needs no viewport option when the page answers", async () => {
    const client = new RecordingClient();
    client.evaluateAnswer = { kind: "script", world: "isolated", ok: true, json: [1000, 800] };
    const automation = new AutomationClient(client, new EngineInputInjector(client, { touch: false }));
    await automation.dropFiles("e1", ["/tmp/a.png"]);
    expect(dropOf(client).path[0]).toMatchObject({ x: 150, y: 0 });
  });

  it("clickAt reads the real viewport in the isolated world and refuses a point outside it", async () => {
    const { client, automation } = setup();
    client.evaluateAnswer = { kind: "script", world: "isolated", ok: true, json: [400, 300] };
    // (500, 100) is inside the 1280 x 720 fallback, so only the page answer refuses it.
    await expect(automation.clickAt({ x: 500, y: 100 })).rejects.toMatchObject({ code: "out_of_viewport" });
    await expect(automation.mouseMove({ x: 100, y: 301 })).rejects.toBeInstanceOf(EngineCallError);
    expect(client.calls).toEqual([
      { method: "evaluate", params: { script: "[innerWidth, innerHeight]", world: "isolated" } },
      { method: "evaluate", params: { script: "[innerWidth, innerHeight]", world: "isolated" } },
    ]);
  });

  it("clickAt sends one gesture and no engine click call", async () => {
    const { client, automation } = setup();
    client.evaluateAnswer = { kind: "script", world: "isolated", ok: true, json: [400, 300] };
    await automation.clickAt({ x: 400, y: 300 }, "middle");
    expect(client.methods()).toEqual(["evaluate", "dispatchGesture"]);
    expect(gestureOf(client.calls[1])).toMatchObject({ type: "pointer", touch: false, pointer: { kind: "click", button: "middle" } });
  });

  it("touch mode refuses mouseMove before any engine call", async () => {
    const { client, automation } = setup({ touch: true });
    await expect(automation.mouseMove({ x: 10, y: 10 })).rejects.toMatchObject({ code: "hover_not_supported_on_touch" });
    expect(client.calls).toEqual([]);
  });

  it("nearestEdgePoint picks each of the four edges", () => {
    const viewport = { width: 1000, height: 800 };
    expect(nearestEdgePoint({ x: 10, y: 400 }, viewport)).toEqual({ x: 0, y: 400 });
    expect(nearestEdgePoint({ x: 990, y: 400 }, viewport)).toEqual({ x: 1000, y: 400 });
    expect(nearestEdgePoint({ x: 500, y: 5 }, viewport)).toEqual({ x: 500, y: 0 });
    expect(nearestEdgePoint({ x: 500, y: 790 }, viewport)).toEqual({ x: 500, y: 800 });
  });

  it("evaluate, file chooser and cookies map to their engine methods", async () => {
    const { client, automation } = setup();
    await automation.evaluate("1 + 1");
    await automation.evaluate("window.app", "main");
    await automation.armFileChooser(["/tmp/a.png"]);
    expect((await automation.fileChooserOutcome(5000)).state).toBe("consumed");
    expect(await automation.getCookies()).toEqual([]);
    await automation.getCookies(["https://example.com"]);
    expect(client.calls).toEqual([
      { method: "evaluate", params: { script: "1 + 1" } },
      { method: "evaluate", params: { script: "window.app", world: "main" } },
      { method: "armFileChooser", params: { paths: ["/tmp/a.png"] } },
      { method: "fileChooserOutcome", params: { waitMs: 5000 } },
      { method: "getCookies", params: {} },
      { method: "getCookies", params: { urls: ["https://example.com"] } },
    ]);
  });
});
