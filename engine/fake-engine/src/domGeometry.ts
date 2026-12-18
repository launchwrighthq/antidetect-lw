// Layout for a jsdom window, which has none. Each tagged element takes its box
// from the page model, in the viewport of its frame. The patch covers what a
// selector engine reads: getBoundingClientRect, getClientRects, the offset
// properties, checkVisibility, elementFromPoint and the scroll offsets.

import type { Box } from "@antidetect/contracts";

// The part of the jsdom API this file reads. The repo has no jsdom typings.
export interface DomElement {
  tagName: string;
  parentElement: DomElement | null;
  shadowRoot: DomParent | null;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): Iterable<DomElement>;
}

export interface DomParent {
  host?: DomElement;
  activeElement?: DomElement | null;
  querySelectorAll(selector: string): Iterable<DomElement>;
}

interface DomStyle {
  display: string;
  visibility: string;
}

export interface DomWindow {
  eval(script: string): unknown;
  close(): void;
  document: DomParent & { body: DomElement; activeElement: DomElement | null };
  Element: { prototype: object };
  HTMLElement: { prototype: object };
  HTMLInputElement: { prototype: { select(): void } };
  DOMRect: new (x: number, y: number, width: number, height: number) => object;
  getComputedStyle(element: DomElement): DomStyle;
}

export interface Layout {
  viewport: Box;
  scrollY: number;
  // Viewport boxes by data-ref, and by data-label-of for label elements.
  boxes: Map<string, Box>;
  labelBoxes: Map<string, Box>;
}

const TAGGED = "[data-ref],[data-label-of]";
const ZERO: Box = { x: 0, y: 0, width: 0, height: 0 };

function isEmpty(box: Box): boolean {
  return box.width <= 0 || box.height <= 0;
}

function union(boxes: Box[]): Box {
  const visible = boxes.filter((box) => !isEmpty(box));
  if (visible.length === 0) return ZERO;
  const left = Math.min(...visible.map((box) => box.x));
  const top = Math.min(...visible.map((box) => box.y));
  const right = Math.max(...visible.map((box) => box.x + box.width));
  const bottom = Math.max(...visible.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Every tagged element in document order, shadow root content included.
export function taggedElements(root: DomParent): DomElement[] {
  const found: DomElement[] = [];
  for (const element of root.querySelectorAll(`${TAGGED},[data-shadow-host]`)) {
    if (element.getAttribute("data-shadow-host") !== null) {
      if (element.shadowRoot) found.push(...taggedElements(element.shadowRoot));
    } else {
      found.push(element);
    }
  }
  return found;
}

function ownBox(element: DomElement, layout: Layout): Box | undefined {
  const ref = element.getAttribute("data-ref") ?? element.getAttribute("data-shadow-host");
  if (ref !== null) return layout.boxes.get(ref) ?? ZERO;
  const labelOf = element.getAttribute("data-label-of");
  if (labelOf !== null) return layout.labelBoxes.get(labelOf) ?? ZERO;
  if (element.tagName === "HTML" || element.tagName === "BODY") return layout.viewport;
  return undefined;
}

export function boxOf(element: DomElement, layout: Layout): Box {
  return ownBox(element, layout) ?? union(taggedElements(element).map((child) => ownBox(child, layout) ?? ZERO));
}

function styleVisible(window: DomWindow, element: DomElement): boolean {
  for (let node: DomElement | null = element; node !== null; node = node.parentElement ?? null) {
    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

function contains(box: Box, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
}

function define(target: object, name: string, get: (this: DomElement) => unknown): void {
  Object.defineProperty(target, name, { configurable: true, get });
}

export function installLayout(window: DomWindow, layout: Layout): void {
  const element = window.Element.prototype;
  const html = window.HTMLElement.prototype;
  const rect = (box: Box): object => new window.DOMRect(box.x, box.y, box.width, box.height);
  Object.assign(element, {
    getBoundingClientRect(this: DomElement) {
      return rect(boxOf(this, layout));
    },
    getClientRects(this: DomElement) {
      const box = boxOf(this, layout);
      return isEmpty(box) ? [] : [rect(box)];
    },
    checkVisibility(this: DomElement) {
      return !isEmpty(boxOf(this, layout)) && styleVisible(window, this);
    },
    scrollIntoView() {},
  });
  define(html, "offsetWidth", function () {
    return boxOf(this, layout).width;
  });
  define(html, "offsetHeight", function () {
    return boxOf(this, layout).height;
  });
  define(html, "offsetLeft", function () {
    return boxOf(this, layout).x;
  });
  define(html, "offsetTop", function () {
    return boxOf(this, layout).y + layout.scrollY;
  });
  define(html, "offsetParent", function () {
    return isEmpty(boxOf(this, layout)) || !styleVisible(window, this) ? null : window.document.body;
  });
  define(html, "innerText", function () {
    return (this as unknown as { textContent: string | null }).textContent ?? "";
  });
  Object.assign(window.document, {
    elementFromPoint(x: number, y: number) {
      const hit = [...taggedElements(window.document)].reverse().find((candidate) => contains(boxOf(candidate, layout), x, y));
      return hit ?? window.document.body;
    },
  });
  for (const name of ["scrollY", "pageYOffset"]) Object.defineProperty(window, name, { value: layout.scrollY });
  for (const name of ["scrollX", "pageXOffset"]) Object.defineProperty(window, name, { value: 0 });
  Object.defineProperty(window, "innerWidth", { value: layout.viewport.width });
  Object.defineProperty(window, "innerHeight", { value: layout.viewport.height });
  // jsdom has no visual viewport; the fake page never zooms.
  Object.defineProperty(window, "visualViewport", {
    value: { width: layout.viewport.width, height: layout.viewport.height, scale: 1, offsetLeft: 0, offsetTop: 0 },
  });
}
