// A small in-memory page model. The fake engine keeps one per session. The
// main document holds the elements and the child frames. Element boxes are
// document CSS pixels of their own frame; viewportBox maps them to the top-level
// viewport through the scroll offset and the frame box. pageFixtures.ts builds
// the page for a URL.

import type {
  A11yNode,
  Box,
  DialogType,
  FrameId,
  LoadPhase,
  Point,
  Snapshot,
  SnapshotElement,
  SnapshotState,
  UploadedFile,
} from "@antidetect/contracts";
import type { RequestSpec } from "./traffic.ts";

// A file chooser that a click opens. "input" is an <input type=file>, "picker"
// is a button that calls showOpenFilePicker.
export interface FileChooserModel {
  api: "input" | "picker";
  multiple: boolean;
  files: UploadedFile[];
}

// accepts false models a target that does not cancel dragover.
export interface DropZoneModel {
  accepts: boolean;
  files: UploadedFile[];
}

// The widget title holds a quote, so a selector for it tests quoting.
export interface ChallengeModel {
  title: string;
  solved: boolean;
}

export interface LabelModel {
  text: string;
  box: Box;
}

export interface SelectOption {
  value: string;
  label: string;
}

// What a click on the element starts besides focus and state changes.
export type ElementAction =
  | { kind: "request"; build: (doc: DocumentModel) => RequestSpec }
  | { kind: "dialog"; type: DialogType; message: string; defaultPrompt?: string }
  | { kind: "navigate"; url: string }
  // A link with target=_blank: the URL opens in a new active tab of the opener's window.
  | { kind: "popup"; url: string };

export interface PageElement {
  ref: string;
  role: string;
  name: string;
  box: Box;
  focusable: boolean;
  editable: boolean;
  value: string;
  chooser?: FileChooserModel;
  // The ref of the file input that a click on this element opens.
  opens?: string;
  dropZone?: DropZoneModel;
  challenge?: ChallengeModel;
  inputType?: "text" | "email" | "password";
  placeholder?: string;
  label?: LabelModel;
  // A checkbox. "mixed" is an indeterminate box.
  checked?: boolean | "mixed";
  // A toggle button.
  pressed?: boolean | "mixed";
  disabled?: true;
  expanded?: boolean;
  selected?: boolean;
  options?: SelectOption[];
  selectedIndex?: number;
  // display: none, so the box is empty.
  hidden?: boolean;
  // Rendered inside an open shadow root.
  inShadow?: boolean;
  // An iframe element: the child frame it owns, its name and src attributes.
  frame?: { id: FrameId; name: string; src: string };
  // The selected text range of an editable element, [start, end].
  selection?: [number, number];
  action?: ElementAction;
}

export const CHALLENGE_TOKEN = "fake-challenge-token";

// The file a download URL serves. byteLength is the announced size; readBytes
// yields the full bytes and runs only when the policy keeps them, so an oversize
// file names a size without allocating it. danger is the browser flag reason,
// null for a safe file. arrivalMs over 0 makes the file arrive in chunks parts,
// so a reader sees a growing total before the end.
export interface DownloadContent {
  url: string;
  suggestedFilename: string;
  mimeType: string;
  byteLength: number;
  totalBytes: number | null;
  danger: string | null;
  arrivalMs: number;
  chunks: number;
  readBytes: () => Buffer;
}

export interface DocumentModel {
  frameId: FrameId;
  url: string;
  title: string;
  elements: PageElement[];
  focusedRef?: string;
  // Requests the document sends while it loads.
  loadRequests: RequestSpec[];
}

export interface ChildFrame extends DocumentModel {
  parentFrameId: FrameId;
  name: string;
  isOOPIF: boolean;
  loadState: LoadPhase;
}

export interface PageModel extends DocumentModel {
  frames: ChildFrame[];
  viewport: { width: number; height: number };
  scrollY: number;
  // The frame that gets key input: the frame of the last click.
  activeFrameId: FrameId;
}

// The border width of an iframe element. The frame box is the element box
// inset by it.
const IFRAME_BORDER = 2;

export function documents(page: PageModel): DocumentModel[] {
  return [page, ...page.frames];
}

export function findDocument(page: PageModel, frameId: FrameId): DocumentModel | undefined {
  return documents(page).find((doc) => doc.frameId === frameId);
}

export function locateElement(page: PageModel, ref: string): { element: PageElement; doc: DocumentModel } | undefined {
  for (const doc of documents(page)) {
    const element = doc.elements.find((candidate) => candidate.ref === ref);
    if (element) return { element, doc };
  }
  return undefined;
}

export function findElement(page: PageModel, ref: string): PageElement | undefined {
  return locateElement(page, ref)?.element;
}

function contains(box: Box, point: Point): boolean {
  return point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
}

export function emptyBox(box: Box): boolean {
  return box.width <= 0 || box.height <= 0;
}

// The frame content box in top-level viewport CSS pixels, absent when the
// owner element has no layout box.
export function frameBox(page: PageModel, frame: ChildFrame): Box | undefined {
  const owner = page.elements.find((element) => element.frame?.id === frame.frameId);
  if (!owner || owner.hidden || emptyBox(owner.box)) return undefined;
  return {
    x: owner.box.x + IFRAME_BORDER,
    y: owner.box.y + IFRAME_BORDER - page.scrollY,
    width: owner.box.width - 2 * IFRAME_BORDER,
    height: owner.box.height - 2 * IFRAME_BORDER,
  };
}

// The offset that maps a box of the document into the top-level viewport.
export function documentOffset(page: PageModel, doc: DocumentModel): Point | undefined {
  if (doc === page) return { x: 0, y: -page.scrollY };
  const box = frameBox(page, doc as ChildFrame);
  return box === undefined ? undefined : { x: box.x, y: box.y };
}

export function shiftBox(box: Box, offset: Point): Box {
  return { x: box.x + offset.x, y: box.y + offset.y, width: box.width, height: box.height };
}

function hitBoxes(element: PageElement): Box[] {
  if (element.hidden) return [];
  return element.label ? [element.box, element.label.box] : [element.box];
}

function hitIn(doc: DocumentModel, point: Point): PageElement | undefined {
  return [...doc.elements].reverse().find((element) => hitBoxes(element).some((box) => contains(box, point)));
}

// The topmost element under a viewport point and its document. A child frame
// paints over its owner, and a later element over an earlier one. A label box
// counts as its control, as a click on a label activates the control.
export function hitTest(page: PageModel, point: Point): { element: PageElement; doc: DocumentModel } | undefined {
  for (const frame of [...page.frames].reverse()) {
    const box = frameBox(page, frame);
    if (box === undefined || !contains(box, point)) continue;
    const element = hitIn(frame, { x: point.x - box.x, y: point.y - box.y });
    if (element) return { element, doc: frame };
  }
  const element = hitIn(page, { x: point.x, y: point.y + page.scrollY });
  return element ? { element, doc: page } : undefined;
}

export function elementAt(page: PageModel, point: Point): PageElement | undefined {
  return hitTest(page, point)?.element;
}

// The chooser that a click on the element opens: its own, or the one of the
// input it opens.
export function chooserFor(page: PageModel, element: PageElement): FileChooserModel | undefined {
  if (element.chooser) return element.chooser;
  return element.opens === undefined ? undefined : findElement(page, element.opens)?.chooser;
}

// The scroll range of the main document: its content height past the viewport.
export function maxScrollY(page: PageModel): number {
  const bottom = Math.max(0, ...page.elements.map((element) => element.box.y + element.box.height));
  return Math.max(0, bottom + 16 - page.viewport.height);
}

function fileNames(files: UploadedFile[]): string {
  return files.map((file) => file.name).join(", ");
}

function displayValue(element: PageElement): string {
  if (element.chooser) return fileNames(element.chooser.files);
  if (element.dropZone) return fileNames(element.dropZone.files);
  if (element.options) return element.options[element.selectedIndex ?? 0]?.label ?? "";
  return element.value;
}

function stateOf(element: PageElement): SnapshotState {
  const { checked, pressed, disabled, expanded, selected } = element;
  const state: SnapshotState = { checked, pressed, disabled, expanded, selected };
  return Object.fromEntries(Object.entries(state).filter(([, value]) => value !== undefined));
}

function toA11yNode(element: PageElement, page: PageModel): A11yNode {
  const value = displayValue(element);
  const frame = page.frames.find((candidate) => candidate.frameId === element.frame?.id);
  const children = frame ? frame.elements.filter((child) => !child.hidden).map((child) => toA11yNode(child, page)) : [];
  return {
    ref: element.ref,
    role: element.role,
    name: element.name,
    ...(value === "" ? {} : { value }),
    ...stateOf(element),
    children,
  };
}

function toSnapshotElement(element: PageElement, offset: Point): SnapshotElement {
  return {
    ref: element.ref,
    role: element.role,
    name: element.name,
    ...stateOf(element),
    box: shiftBox(element.box, offset),
    focusable: element.focusable,
    editable: element.editable,
  };
}

export function snapshotPage(page: PageModel): Snapshot {
  const tree: A11yNode = {
    ref: "root",
    role: "document",
    name: page.title,
    children: page.elements.filter((element) => !element.hidden).map((element) => toA11yNode(element, page)),
  };
  const elements: SnapshotElement[] = [];
  for (const doc of documents(page)) {
    const offset = documentOffset(page, doc);
    if (offset === undefined) continue;
    for (const element of doc.elements) if (!element.hidden) elements.push(toSnapshotElement(element, offset));
  }
  const snapshot: Snapshot = { url: page.url, title: page.title, tree, elements };
  const focused = findDocument(page, page.activeFrameId)?.focusedRef;
  if (focused !== undefined) snapshot.focusedRef = focused;
  return snapshot;
}
