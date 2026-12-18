// The page reads of the built-in solver and the success checks. Each script
// runs in the isolated world, so the page sees no call (spec 3.5). A script
// that takes data gets it as JSON in the constant args.

import type { Box } from "@antidetect/contracts";

export function scriptWithArgs(args: unknown, body: string): string {
  return `(() => {\nconst args = ${JSON.stringify(args)};\n${body}\n})()`;
}

// [title, href] of the document.
export const PAGE_STATE_SCRIPT = "[document.title, location.href]";

// A page may rename the Turnstile response field (response-field-name), but
// Turnstile always gives it the id cf-chl-widget-<widget id>_response.
export const TURNSTILE_FIELD_SELECTOR = 'input[name="cf-turnstile-response"], input[id^="cf-chl-widget-"][id$="_response"]';

// true when a Turnstile response field holds a value.
export const TURNSTILE_FILLED_SCRIPT = `Array.from(document.querySelectorAll(${JSON.stringify(TURNSTILE_FIELD_SELECTOR)})).some((field) => field.value !== "")`;

// true when a g-recaptcha-response textarea holds a value.
export const RECAPTCHA_FILLED_SCRIPT = `Array.from(document.querySelectorAll('textarea[name="g-recaptcha-response"], #g-recaptcha-response')).some((field) => field.value !== "")`;

export interface ConsentLayer {
  // The root element of the banner, such as #onetrust-consent-sdk.
  root: string;
  // The buttons that close it, best first.
  dismiss: readonly string[];
}

// Finds the widget node for args.box: the iframe, or the empty Turnstile shadow
// host, whose box at one scale matches args.box. listFrames gives a phone
// profile's boxes at another scale than the page's CSS pixels, which clickAt
// takes (0.938 on a Pixel 10, 2026-12-17). The frame is as tall as args.box
// says, at the top of a host that can be taller.
const FIND_WIDGET = `
const near = (a, b) => Math.abs(a - b) <= 2;
const findWidget = () => {
  for (const node of document.querySelectorAll("iframe, div:empty")) {
    const r = node.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const s = args.box.width / r.width;
    if (near(r.x * s, args.box.x) && near(r.y * s, args.box.y) && r.height * s >= args.box.height - 2) {
      return { node, rect: { x: r.x, y: r.y, width: r.width, height: args.box.height / s } };
    }
  }
  return null;
};`;

// Runs in the top document: the widget frame's box in CSS pixels, or null
// when no node matches the listFrames box.
export function widgetRectScript(box: Box): string {
  return scriptWithArgs(
    { box },
    `${FIND_WIDGET}
const found = findWidget();
return found === null ? null : found.rect;`,
  );
}

// Runs in the top document; the point and the box are CSS pixels. An element
// at the point above the widget node and not inside it covers the point. null
// when nothing covers it, or when no node matches the box. A cover inside a
// known consent layer gives the box of its first dismiss button whose centre
// is inside view, the visible width and height. A phone shows the OneTrust
// close button 3 px past the right edge, and Reject All below the fold (2026-12-17).
export function clickCoverScript(point: { x: number; y: number }, box: Box, layers: readonly ConsentLayer[], view: { width: number; height: number }): string {
  return scriptWithArgs(
    { point, box, layers, view },
    `${FIND_WIDGET}
const found = findWidget();
if (found === null) return null;
const widget = found.node;
const top = document.elementsFromPoint(args.point.x, args.point.y)[0];
if (top === undefined || top === widget || widget.contains(top)) return null;
const name = top.tagName.toLowerCase() + (top.id ? "#" + top.id : "") + (typeof top.className === "string" && top.className ? "." + top.className.trim().split(/\\s+/).join(".") : "");
const shown = (node) => {
  const r = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return r.width > 0 && r.height > 0 && cx >= 0 && cy >= 0 && cx <= args.view.width && cy <= args.view.height
    && style.display !== "none" && style.visibility !== "hidden";
};
for (const layer of args.layers) {
  const root = top.closest(layer.root);
  if (root === null) continue;
  for (const selector of layer.dismiss) {
    const button = Array.from(root.querySelectorAll(selector)).find(shown);
    if (button === undefined) continue;
    const r = button.getBoundingClientRect();
    return { cover: name, dismiss: { x: r.x, y: r.y, width: r.width, height: r.height } };
  }
}
return { cover: name, dismiss: null };`,
  );
}

// Runs in the anchor frame: true when the checkbox shows the checked state.
export const RECAPTCHA_CHECKED_SCRIPT = `(() => {
  const anchor = document.querySelector("#recaptcha-anchor");
  return (anchor !== null && anchor.getAttribute("aria-checked") === "true") || document.querySelector(".recaptcha-checkbox-checked") !== null;
})()`;

// Runs in the Turnstile frame: true when it shows its fail, expired or timeout
// state. Content in a closed shadow root stays out of reach.
export const TURNSTILE_ERROR_SCRIPT = `(() => {
  const roots = [document];
  if (document.body && document.body.shadowRoot) roots.push(document.body.shadowRoot);
  return roots.some((root) => Array.from(root.querySelectorAll("#fail, #expired, #timeout")).some((node) => {
    const style = getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden";
  }));
})()`;

const FIELD_SELECTOR = 'input:not([type]), input[type="text"], input[type="search"], input[type="tel"], textarea';

// Finds the visible img nearest the centre of args.box, within one box size.
const FIND_IMAGE = `
const visible = (node) => {
  const rect = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
};
const boxOf = (node) => {
  const rect = node.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
};
const findImage = () => {
  const cx = args.box.x + args.box.width / 2;
  const cy = args.box.y + args.box.height / 2;
  let best = null;
  let bestDistance = Infinity;
  for (const image of Array.from(document.images)) {
    if (!visible(image)) continue;
    const rect = image.getBoundingClientRect();
    const distance = Math.hypot(rect.x + rect.width / 2 - cx, rect.y + rect.height / 2 - cy);
    if (distance < bestDistance) { best = image; bestDistance = distance; }
  }
  return best !== null && bestDistance <= Math.max(args.box.width, args.box.height) ? best : null;
};`;

export interface ImageForm {
  src: string;
  field: Box | null;
  submit: Box | null;
}

// The captcha image of an image text challenge, its answer field (the first
// text field after the image in its form) and the submit button (the first
// button after the field in that form), as the 2.4 recipe row names them.
// null when no image sits at the box.
export function imageFormScript(box: Box): string {
  return scriptWithArgs(
    { box, fieldSelector: FIELD_SELECTOR },
    `${FIND_IMAGE}
const image = findImage();
if (image === null) return null;
const src = image.currentSrc || image.src;
let scope = image.closest("form");
for (let node = image.parentElement; scope === null && node !== null; node = node.parentElement) {
  if (node.querySelector(args.fieldSelector) !== null) scope = node;
}
if (scope === null) return { src, field: null, submit: null };
const after = (anchor, node) => (anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const fields = Array.from(scope.querySelectorAll(args.fieldSelector)).filter(visible);
const field = fields.find((node) => after(image, node)) || fields[0] || null;
const buttons = Array.from(scope.querySelectorAll('button, input[type="submit"], [role="button"]'));
const submit = buttons.find((node) => visible(node) && !node.disabled && (field === null || after(field, node))) || null;
return { src, field: field === null ? null : boxOf(field), submit: submit === null ? null : boxOf(submit) };`,
  );
}

// The captcha image as a PNG data URL, or null when the canvas is tainted by a
// cross-origin image or no image sits at the box.
export function imageBytesScript(box: Box): string {
  return scriptWithArgs(
    { box },
    `${FIND_IMAGE}
const image = findImage();
if (image === null || !image.complete || image.naturalWidth === 0) return null;
const canvas = document.createElement("canvas");
canvas.width = image.naturalWidth;
canvas.height = image.naturalHeight;
canvas.getContext("2d").drawImage(image, 0, 0);
try {
  return canvas.toDataURL("image/png");
} catch (error) {
  if (error && error.name === "SecurityError") return null;
  throw error;
}`,
  );
}
