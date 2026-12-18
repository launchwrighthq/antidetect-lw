// An EngineController over a live jsdom document, for the locator tools. The
// selector script runs in the document as the engine would run it. jsdom has
// no layout, so data-box="x y width height" gives an element its box in the
// viewport of its frame. A click hits the topmost box under the point, focuses
// and clicks it; keys edit the focused control; a wheel scroll moves every box
// of the main document. Each call is recorded for the test to read.

import { createRequire } from "node:module";
import type { Box, EngineMethod, FrameInfo, Ok } from "@antidetect/contracts";
import type { EngineController, KeyAction, PointAction } from "../src/engineController.ts";

// The part of the jsdom API this file and its tests read. The repo has no DOM
// typings in this package.
export interface DomElement {
  id: string;
  localName: string;
  value: string;
  checked: boolean;
  selectedIndex: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  options: ArrayLike<{ disabled: boolean }>;
  ownerDocument: DomDocument;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  closest(selector: string): DomElement | null;
  matches(selector: string): boolean;
  focus(): void;
  click(): void;
  dispatchEvent(event: unknown): boolean;
}
export interface DomDocument {
  activeElement: DomElement | null;
  body: DomElement;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): Iterable<DomElement>;
  elementFromPoint?(x: number, y: number): DomElement | null;
}
interface DomWindow {
  eval(script: string): unknown;
  document: DomDocument;
  Element: { prototype: { getBoundingClientRect: unknown } };
  Event: new (type: string, init: { bubbles: boolean }) => unknown;
}
interface JsdomModule {
  JSDOM: new (html: string, options: { runScripts: "outside-only"; pretendToBeVisual: boolean }) => { window: DomWindow };
}

// jsdom is a dependency of the fake engine, so it resolves from there.
const fakeEngineEntry = createRequire(import.meta.url).resolve("@antidetect/fake-engine");
const { JSDOM } = createRequire(fakeEngineEntry)("jsdom") as JsdomModule;

export const VIEWPORT = { width: 1280, height: 720 };
export const DOM_TAB = "tab-1";
const OK: Ok = { ok: true };
const BLANK_PNG = "iVBORw0KGgo=";

export interface DomCall {
  method: EngineMethod | "pointAt" | "keyboard";
  params: unknown;
}

export interface ChildFrame {
  frameId: string;
  box: Box;
  html: string;
}

function boxOf(el: DomElement): Box {
  const parts = (el.getAttribute("data-box") ?? "").split(/\s+/).filter(Boolean).map(Number);
  if (parts.length !== 4) return { x: 0, y: 0, width: 0, height: 0 };
  const [x, y, width, height] = parts as [number, number, number, number];
  return { x, y, width, height };
}

function makeWindow(html: string, size: { width: number; height: number }): DomWindow {
  const { window } = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: "outside-only", pretendToBeVisual: true });
  Object.defineProperty(window, "innerWidth", { value: size.width });
  Object.defineProperty(window, "innerHeight", { value: size.height });
  window.Element.prototype.getBoundingClientRect = function rect(this: DomElement) {
    const box = boxOf(this);
    return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height, toJSON: () => box };
  };
  window.document.elementFromPoint = (x: number, y: number) => topmost(window.document, x, y) ?? window.document.body;
  return window;
}

function contains(box: Box, x: number, y: number): boolean {
  return box.width > 0 && x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
}

export interface DomController extends EngineController {
  calls: DomCall[];
  main: DomWindow;
  frame(frameId: string): DomWindow;
}

// platform is navigator.userAgentData.platform of the device, which picks the
// select-all chord of locator_fill.
export function domController(html: string, frames: ChildFrame[] = [], platform = "Windows"): DomController {
  const main = makeWindow(html, VIEWPORT);
  const children = new Map(frames.map((frame) => [frame.frameId, { ...frame, window: makeWindow(frame.html, frame.box) }]));
  const calls: DomCall[] = [];
  let armed: string[] | undefined;
  let consumed = false;
  let clickedDoc = main.document;

  const windowOf = (frameId?: string): DomWindow => {
    if (frameId === undefined) return main;
    const child = children.get(frameId);
    if (!child) throw Object.assign(new Error(`no frame ${frameId}`), { code: "no_such_frame" });
    return child.window;
  };

  const hit = (x: number, y: number): DomElement | undefined => {
    for (const child of children.values()) {
      if (contains(child.box, x, y)) return topmost(child.window.document, x - child.box.x, y - child.box.y);
    }
    return topmost(main.document, x, y);
  };

  const click = (x: number, y: number) => {
    const target = hit(x, y);
    if (!target) return;
    clickedDoc = target.ownerDocument;
    target.focus();
    target.click();
    const fileInput = target.closest("label")?.matches("[for]")
      ? target.ownerDocument.querySelector(`#${target.closest("label")!.getAttribute("for")}`)
      : target;
    const opens = target.closest("[data-opens-chooser]") ?? (fileInput?.matches("input[type=file]") ? fileInput : null);
    if (opens && armed) consumed = true;
  };

  const press = (key: string, modifiers: readonly string[] = []) => {
    const windows = [main, ...[...children.values()].map((child) => child.window)];
    const focused = (w: DomWindow) => w.document.activeElement !== null && w.document.activeElement !== w.document.body;
    const owner = windows.find((w) => w.document === clickedDoc && focused(w)) ?? windows.find(focused) ?? main;
    const el = owner.document.activeElement;
    if (!el) return;
    if (el.localName === "select") {
      const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
      let index = el.selectedIndex + step;
      while (el.options[index]?.disabled) index += step;
      if (step !== 0 && el.options[index]) {
        el.selectedIndex = index;
        el.dispatchEvent(new owner.Event("change", { bubbles: true }));
      }
      return;
    }
    if (key === "a" && (modifiers.includes("Control") || modifiers.includes("Meta"))) {
      el.selectionStart = 0;
      el.selectionEnd = el.value.length;
      return;
    }
    if (key === "Backspace") {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      el.value = start === end ? el.value.slice(0, Math.max(0, start - 1)) : el.value.slice(0, start) + el.value.slice(end);
      return;
    }
    if (key.length === 1) el.value += key;
  };

  const answers: Partial<Record<EngineMethod, (params: never) => unknown>> = {
    // One open tab, so a tool with no tab resolves to it (agent-control spec 2.13).
    listTabs: () => ({ tabs: [{ id: DOM_TAB, url: "https://example.com/", title: "example.com", windowId: "window-1", active: true, default: true }] }),
    evaluate: async (params: { script: string; world?: string; frameId?: string }) => {
      const window = windowOf(params.frameId);
      try {
        const value = await window.eval(params.script);
        return { kind: "script", world: params.world ?? "isolated", ok: true, json: JSON.parse(JSON.stringify(value ?? null)) };
      } catch (error) {
        return { kind: "script", world: params.world ?? "isolated", ok: false, error: (error as Error).message };
      }
    },
    listFrames: () => ({
      frames: [
        { frameId: "f1", url: "https://example.com/", name: "", origin: "https://example.com", isOOPIF: false, visible: true, loadState: "load", box: { x: 0, y: 0, ...VIEWPORT } },
        ...[...children.values()].map(
          (child): FrameInfo => ({ frameId: child.frameId, parentFrameId: "f1", url: "https://frame.test/", name: "", origin: "https://frame.test", isOOPIF: true, visible: true, loadState: "load", box: child.box }),
        ),
      ],
    }),
    scroll: (params: { deltaX: number; deltaY: number }) => {
      for (const el of main.document.querySelectorAll("[data-box]")) {
        const box = boxOf(el);
        el.setAttribute("data-box", `${box.x - params.deltaX} ${box.y - params.deltaY} ${box.width} ${box.height}`);
      }
      return OK;
    },
    screenshot: () => ({ format: "png", width: 1, height: 1, dataBase64: BLANK_PNG }),
    readFingerprint: () => ({ navigator: { userAgentData: { platform } } }),
    armFileChooser: (params: { paths: string[] }) => {
      armed = params.paths;
      consumed = false;
      return OK;
    },
    fileChooserOutcome: () => {
      const outcome = consumed ? { state: "consumed", files: armed!.map((path) => ({ name: path.split("/").at(-1), size: 1 })) } : { state: "expired" };
      armed = undefined;
      return outcome;
    },
  };

  return {
    calls,
    main,
    frame: (frameId) => windowOf(frameId),
    async call(method, params) {
      calls.push({ method, params });
      const answer = answers[method];
      if (!answer) throw new Error(`the dom controller has no ${method}`);
      return (await answer(params as never)) as never;
    },
    async pointAt(action: PointAction) {
      calls.push({ method: "pointAt", params: action });
      if (action.kind === "click") click(action.x, action.y);
      if (action.kind === "doubleClick") {
        click(action.x, action.y);
        click(action.x, action.y);
      }
      return OK;
    },
    async keyboard(action: KeyAction) {
      calls.push({ method: "keyboard", params: action });
      if (action.kind === "press") press(action.key, action.modifiers);
      else if (action.kind === "type") for (const key of action.text) press(key);
      return OK;
    },
  };
}

function topmost(doc: DomDocument, x: number, y: number): DomElement | undefined {
  return [...doc.querySelectorAll("[data-box]")].reverse().find((el) => contains(boxOf(el), x, y));
}

export function engineCalls(controller: DomController, method: DomCall["method"]): unknown[] {
  return controller.calls.filter((call) => call.method === method).map((call) => call.params);
}
