// What trusted input does to the page model: a click focuses, toggles and
// activates; a key edits the focused control or moves the selection; a drag
// moves a slider; a scroll moves the main document. A change that reaches past
// the model (a request, a dialog, a navigation, a popup, a file chooser) comes back as
// an InputEffect for the engine to run.

import type { DialogType, KeyModifier, Point } from "@antidetect/contracts";
import {
  chooserFor,
  documentOffset,
  findDocument,
  hitTest,
  maxScrollY,
  type DocumentModel,
  type FileChooserModel,
  type PageElement,
  type PageModel,
} from "./pageModel.ts";
import type { RequestSpec } from "./traffic.ts";

export type InputEffect =
  | { kind: "request"; spec: RequestSpec; doc: DocumentModel }
  | { kind: "dialog"; type: DialogType; message: string; defaultPrompt?: string; doc: DocumentModel }
  | { kind: "navigate"; url: string; doc: DocumentModel }
  | { kind: "popup"; url: string; foreground: boolean }
  | { kind: "chooser"; chooser: FileChooserModel };

export interface Hit {
  element: PageElement;
  doc: DocumentModel;
}

function takesFocus(element: PageElement): boolean {
  return element.editable || element.checked !== undefined || element.options !== undefined || element.role === "slider";
}

// A link clicked with Control or Meta held opens in a background tab, as in
// Chrome on Linux and Windows (Control) and on macOS (Meta).
function opensInBackground(modifiers: readonly KeyModifier[]): boolean {
  return modifiers.includes("Control") || modifiers.includes("Meta");
}

function actionEffects(element: PageElement, doc: DocumentModel, modifiers: readonly KeyModifier[]): InputEffect[] {
  const action = element.action;
  if (action === undefined) return [];
  if (action.kind === "request") return [{ kind: "request", spec: action.build(doc), doc }];
  const background = opensInBackground(modifiers);
  if (action.kind === "navigate" || action.kind === "popup") {
    const url = new URL(action.url, doc.url).toString();
    if (background) return [{ kind: "popup", url, foreground: false }];
    return [action.kind === "navigate" ? { kind: "navigate", url, doc } : { kind: "popup", url, foreground: true }];
  }
  const effect: InputEffect = { kind: "dialog", type: action.type, message: action.message, doc };
  if (action.defaultPrompt !== undefined) effect.defaultPrompt = action.defaultPrompt;
  return [effect];
}

// A click on no element clears the focus of the frame under the point.
export function landClick(page: PageModel, hit: Hit | undefined, modifiers: readonly KeyModifier[] = []): InputEffect[] {
  const doc = hit?.doc ?? page;
  page.activeFrameId = doc.frameId;
  const element = hit?.element;
  if (element && takesFocus(element)) doc.focusedRef = element.ref;
  else delete doc.focusedRef;
  if (element) delete element.selection;
  if (!element) return [];
  if (element.challenge) element.challenge.solved = true;
  if (element.checked !== undefined) element.checked = element.checked !== true;
  if (element.pressed !== undefined) element.pressed = element.pressed !== true;
  const chooser = chooserFor(page, element);
  const effects: InputEffect[] = chooser ? [{ kind: "chooser", chooser }] : [];
  return [...effects, ...actionEffects(element, doc, modifiers)];
}

function focusedElement(page: PageModel): { element: PageElement; doc: DocumentModel } | undefined {
  const doc = findDocument(page, page.activeFrameId) ?? page;
  const element = doc.elements.find((candidate) => candidate.ref === doc.focusedRef);
  return element ? { element, doc } : undefined;
}

function selectionOf(element: PageElement): [number, number] {
  const length = element.value.length;
  return element.selection ?? [length, length];
}

// A typed character or an IME commit replaces the selection.
export function insertText(element: PageElement, text: string): void {
  const [start, end] = selectionOf(element);
  element.value = element.value.slice(0, start) + text + element.value.slice(end);
  element.selection = [start + text.length, start + text.length];
}

function editText(element: PageElement, key: string): void {
  const length = element.value.length;
  const [start, end] = selectionOf(element);
  const set = (value: string, caret: number): void => {
    element.value = value;
    element.selection = [caret, caret];
  };
  const before = element.value.slice(0, start);
  const after = element.value.slice(end);
  if (key.length === 1) insertText(element, key);
  else if (key === "Backspace") set(start === end ? before.slice(0, -1) + after : before + after, start === end ? Math.max(start - 1, 0) : start);
  else if (key === "Delete") set(start === end ? before + after.slice(1) : before + after, start);
  else if (key === "ArrowLeft" || key === "Home") element.selection = key === "Home" ? [0, 0] : [Math.max(start - 1, 0), Math.max(start - 1, 0)];
  else if (key === "ArrowRight" || key === "End") element.selection = key === "End" ? [length, length] : [Math.min(end + 1, length), Math.min(end + 1, length)];
}

function step(key: string): number {
  if (key === "ArrowDown" || key === "ArrowRight") return 1;
  if (key === "ArrowUp" || key === "ArrowLeft") return -1;
  return 0;
}

function moveFocus(page: PageModel, doc: DocumentModel, from: PageElement | undefined): void {
  const candidates = doc.elements.filter((element) => element.focusable && !element.hidden && element.box.width > 0);
  const index = from === undefined ? -1 : candidates.indexOf(from);
  const next = candidates[(index + 1) % Math.max(candidates.length, 1)];
  if (next) doc.focusedRef = next.ref;
  page.activeFrameId = doc.frameId;
}

// A character key with Control, Alt or Meta held is a shortcut, not text.
// Control+a and Meta+a select the whole value of the focused field.
function runShortcut(page: PageModel, key: string, modifiers: KeyModifier[]): boolean {
  if (key.length !== 1 || !modifiers.some((modifier) => modifier !== "Shift")) return false;
  const element = focusedElement(page)?.element;
  const selectAll = key.toLowerCase() === "a" && (modifiers.includes("Control") || modifiers.includes("Meta"));
  if (element?.editable && selectAll) element.selection = [0, element.value.length];
  return true;
}

// One key of a keys gesture, sent to the focused element of the active frame.
export function pressKey(page: PageModel, key: string, modifiers: KeyModifier[] = []): InputEffect[] {
  if (runShortcut(page, key, modifiers)) return [];
  const target = focusedElement(page);
  if (key === "Tab") {
    moveFocus(page, target?.doc ?? findDocument(page, page.activeFrameId) ?? page, target?.element);
    return [];
  }
  if (!target) return [];
  const { element } = target;
  if (element.editable) editText(element, key);
  else if (element.checked !== undefined && key === " ") element.checked = element.checked !== true;
  else if (element.options) {
    const index = (element.selectedIndex ?? 0) + step(key);
    element.selectedIndex = Math.min(Math.max(index, 0), element.options.length - 1);
  } else if (element.role === "slider") {
    element.value = String(Math.min(Math.max(Number(element.value) + step(key), 0), 100));
  } else if (key === "Enter" || (key === " " && element.role === "button")) {
    return landClick(page, target);
  }
  return [];
}

// The element an IME commit goes to (agent-input-gaps spec 2.10), if any.
export function focusedEditable(page: PageModel): PageElement | undefined {
  const element = focusedElement(page)?.element;
  return element?.editable ? element : undefined;
}

function localPoint(page: PageModel, doc: DocumentModel, point: Point): Point | undefined {
  const offset = documentOffset(page, doc);
  return offset === undefined ? undefined : { x: point.x - offset.x, y: point.y - offset.y };
}

// A drag that starts on a slider sets its value from the release point, 0 at
// the left edge of the slider and 100 at the right.
export function landDrag(page: PageModel, from: Point, to: Point): Hit | undefined {
  const start = hitTest(page, from);
  if (!start || start.element.role !== "slider") return start;
  const end = localPoint(page, start.doc, to);
  if (end === undefined) return start;
  const { box } = start.element;
  const ratio = (end.x - box.x) / box.width;
  start.element.value = String(Math.round(Math.min(Math.max(ratio, 0), 1) * 100));
  return start;
}

export function scrollMain(page: PageModel, deltaY: number): void {
  page.scrollY = Math.min(Math.max(page.scrollY + deltaY, 0), maxScrollY(page));
}
