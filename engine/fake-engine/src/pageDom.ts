// evaluate on the fake engine. Each call renders one document of the page
// model into a fresh jsdom window with the layout of domGeometry.ts. Both
// worlds run in that one window. The window restores the form state, focus and
// selection from the model, and after the script, including a returned
// Promise, it writes back the ones the script changed. Input that lands in the
// model while a Promise is pending keeps its fields. Every other DOM change is
// lost.

import { createRequire } from "node:module";
import type { Box, EvaluateResult, EvaluateWorld } from "@antidetect/contracts";
import { installLayout, taggedElements, type DomElement, type DomWindow, type Layout } from "./domGeometry.ts";
import { frameBox, shiftBox, type ChildFrame, type DocumentModel, type PageElement, type PageModel } from "./pageModel.ts";
import { renderDocument, shadowParts } from "./pageRender.ts";

interface JsdomModule {
  JSDOM: new (html: string, options: { runScripts: "outside-only"; url?: string }) => { window: DomWindow };
}

// The form state of an element as the DOM holds it.
interface FormControl extends DomElement {
  value: string;
  checked: boolean;
  indeterminate: boolean;
  selectedIndex: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  focus(): void;
  select(): void;
  setSelectionRange(start: number, end: number): void;
  attachShadow(init: { mode: "open" }): { innerHTML: string };
}

const requireModule = createRequire(import.meta.url);
let jsdom: JsdomModule | undefined;

// The module loads on the first evaluate, so an engine that never evaluates
// starts without it.
function loadJsdom(): JsdomModule {
  jsdom ??= requireModule("jsdom") as JsdomModule;
  return jsdom;
}

const ZERO: Box = { x: 0, y: 0, width: 0, height: 0 };

// Boxes in the viewport of the document: the main frame scrolls, and a child
// frame has the size of its frame box, or no layout when the box is absent.
function layoutOf(page: PageModel, doc: DocumentModel): Layout {
  const isMain = doc === page;
  const box = isMain ? undefined : frameBox(page, doc as ChildFrame);
  const local = isMain ? { x: 0, y: -page.scrollY } : box === undefined ? undefined : { x: 0, y: 0 };
  const viewport = isMain ? { x: 0, y: 0, ...page.viewport } : box === undefined ? ZERO : { x: 0, y: 0, width: box.width, height: box.height };
  const boxes = new Map<string, Box>();
  const labelBoxes = new Map<string, Box>();
  for (const element of doc.elements) {
    const visible = local !== undefined && !element.hidden;
    boxes.set(element.ref, visible ? shiftBox(element.box, local) : ZERO);
    if (element.label) labelBoxes.set(element.ref, visible ? shiftBox(element.label.box, local) : ZERO);
  }
  return { viewport, scrollY: isMain ? page.scrollY : 0, boxes, labelBoxes };
}

// jsdom refuses a URL it cannot parse, and about:blank is its default.
function httpUrl(url: string): string | undefined {
  return /^https?:\/\//.test(url) ? url : undefined;
}

function controlsByRef(window: DomWindow): Map<string, FormControl> {
  const controls = new Map<string, FormControl>();
  for (const element of taggedElements(window.document)) {
    const ref = element.getAttribute("data-ref");
    if (ref !== null) controls.set(ref, element as FormControl);
  }
  return controls;
}

function restoreState(element: PageElement, control: FormControl, focused: boolean): void {
  if (element.checked !== undefined) {
    control.checked = element.checked === true;
    control.indeterminate = element.checked === "mixed";
  }
  if (element.options) control.selectedIndex = element.selectedIndex ?? 0;
  if (!focused) return;
  control.focus();
  if (!element.editable) return;
  const [start, end] = element.selection ?? [element.value.length, element.value.length];
  if (start === 0 && end === element.value.length && end > 0) control.select();
  else if (control.selectionStart !== null) control.setSelectionRange(start, end);
}

// The form state the DOM held right after the restore, read again after the
// script to find what the script changed.
interface ControlState {
  value: string;
  checked: boolean;
  indeterminate: boolean;
  selectedIndex: number;
  selection: [number | null, number | null];
}

interface OpenWindow {
  window: DomWindow;
  controls: Map<string, FormControl>;
  selectedAll: Set<unknown>;
  restored: Map<string, ControlState>;
  restoredActiveRef: string | null;
}

function controlState(control: FormControl): ControlState {
  return {
    value: control.value,
    checked: control.checked,
    indeterminate: control.indeterminate,
    selectedIndex: control.selectedIndex,
    selection: [control.selectionStart, control.selectionEnd],
  };
}

function openWindow(page: PageModel, doc: DocumentModel): OpenWindow {
  const { window } = new (loadJsdom().JSDOM)(renderDocument(doc), { runScripts: "outside-only", url: httpUrl(doc.url) });
  for (const [ref, html] of shadowParts(doc)) {
    const host = [...window.document.querySelectorAll(`[data-shadow-host="${ref}"]`)][0] as FormControl | undefined;
    if (host) host.attachShadow({ mode: "open" }).innerHTML = html;
  }
  installLayout(window, layoutOf(page, doc));
  const selectedAll = trackSelectAll(window);
  const controls = controlsByRef(window);
  for (const element of doc.elements) {
    const control = controls.get(element.ref);
    if (control) restoreState(element, control, element.ref === doc.focusedRef);
  }
  selectedAll.clear();
  const restored = new Map([...controls].map(([ref, control]) => [ref, controlState(control)]));
  return { window, controls, selectedAll, restored, restoredActiveRef: activeRefOf(window) };
}

// An email input has no selectionStart, so select() on it is tracked here.
function trackSelectAll(window: DomWindow): Set<unknown> {
  const selectedAll = new Set<unknown>();
  const proto = window.HTMLInputElement.prototype;
  const select = proto.select;
  proto.select = function (this: unknown) {
    selectedAll.add(this);
    select.call(this);
  };
  return selectedAll;
}

// The focused element, looking into open shadow roots.
function deepActiveElement(window: DomWindow): DomElement | null {
  let active = window.document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function activeRefOf(window: DomWindow): string | null {
  return deepActiveElement(window)?.getAttribute("data-ref") ?? null;
}

// Writes to the model only the form fields, focus and selection that the
// script changed. A field the script left alone keeps the model's value, which
// input may have changed while the script awaited a Promise.
function writeBack(doc: DocumentModel, open: OpenWindow): void {
  const { controls, selectedAll, restored, window } = open;
  const activeRef = activeRefOf(window);
  const focusMoved = activeRef !== open.restoredActiveRef;
  for (const element of doc.elements) {
    const control = controls.get(element.ref);
    const before = restored.get(element.ref);
    if (!control || !before) continue;
    const now = controlState(control);
    if (element.editable && now.value !== before.value) element.value = now.value;
    if (element.checked !== undefined && (now.checked !== before.checked || now.indeterminate !== before.indeterminate)) {
      element.checked = now.indeterminate ? "mixed" : now.checked;
    }
    if (element.options && now.selectedIndex !== before.selectedIndex) element.selectedIndex = now.selectedIndex;
    const selectionMoved = selectedAll.has(control) || now.selection[0] !== before.selection[0] || now.selection[1] !== before.selection[1];
    if (!focusMoved && !selectionMoved) continue;
    if (element.ref !== activeRef || !element.editable) {
      delete element.selection;
    } else if (selectedAll.has(control)) {
      element.selection = [0, control.value.length];
    } else if (now.selection[0] !== null && now.selection[1] !== null) {
      element.selection = [now.selection[0], now.selection[1]];
    }
  }
  if (!focusMoved) return;
  if (activeRef === null || !controls.has(activeRef)) delete doc.focusedRef;
  else doc.focusedRef = activeRef;
}

// The completion value as JSON. undefined and a function become null.
function toJson(value: unknown): unknown {
  const text = JSON.stringify(value);
  return text === undefined ? null : JSON.parse(text);
}

// A script error comes from the jsdom window, whose Error is another class, so
// instanceof Error is false.
function messageOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) return String(error.message);
  return String(error);
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";
}

// The evaluate answer of a script run: its completion value, awaited when it
// is a promise, as JSON, or the exception text.
export async function scriptResult(world: EvaluateWorld, run: () => unknown): Promise<EvaluateResult> {
  try {
    const completion = run();
    const value = isThenable(completion) ? await completion : completion;
    return { kind: "script", world, ok: true, json: toJson(value) };
  } catch (error) {
    return { kind: "script", world, ok: false, error: messageOf(error) };
  }
}

// globals go on the window before the script runs, such as the chrome object
// of an extension page.
export async function evaluateOnPage(
  page: PageModel,
  doc: DocumentModel,
  script: string,
  world: EvaluateWorld,
  globals: Record<string, unknown> = {},
): Promise<EvaluateResult> {
  const open = openWindow(page, doc);
  const { window } = open;
  Object.assign(window, globals);
  try {
    // window.eval runs the agent script inside the jsdom window: this is the
    // evaluate method itself, the same as page script on the real engine.
    return await scriptResult(world, () => window.eval(script));
  } finally {
    writeBack(doc, open);
    window.close();
  }
}
