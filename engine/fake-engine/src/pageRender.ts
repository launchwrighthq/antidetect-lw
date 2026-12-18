// HTML for a document of the page model. Each element carries data-ref, so a
// script and the geometry patch find it. A label carries data-label-of with
// the ref of its control. An element in a shadow root renders as an empty host
// here, and pageDom.ts attaches the root with shadowParts.

import { CHALLENGE_TOKEN, type DocumentModel, type PageElement } from "./pageModel.ts";

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function controlId(element: PageElement): string {
  return `in-${element.ref}`;
}

function labelHtml(element: PageElement): string {
  if (!element.label) return "";
  return `<label data-label-of="${escapeHtml(element.ref)}" for="${controlId(element)}">${escapeHtml(element.label.text)}</label>`;
}

function hiddenStyle(element: PageElement): string {
  return element.hidden ? ` style="display:none"` : "";
}

function textboxHtml(element: PageElement, ref: string): string {
  const named = element.label ? `id="${controlId(element)}"` : `aria-label="${escapeHtml(element.name)}"`;
  const type = element.inputType === undefined ? "" : ` type="${element.inputType}"`;
  const placeholder = element.placeholder === undefined ? "" : ` placeholder="${escapeHtml(element.placeholder)}"`;
  return `${labelHtml(element)}<input ${ref} ${named}${type}${placeholder} value="${escapeHtml(element.value)}"${hiddenStyle(element)}>`;
}

function controlHtml(element: PageElement, ref: string): string | undefined {
  if (element.checked !== undefined) {
    const checked = element.checked === true ? " checked" : "";
    return `<input ${ref} id="${controlId(element)}" type="checkbox"${checked}${hiddenStyle(element)}>${labelHtml(element)}`;
  }
  if (element.options) {
    const options = element.options
      .map((option, index) => `<option value="${escapeHtml(option.value)}"${index === element.selectedIndex ? " selected" : ""}>${escapeHtml(option.label)}</option>`)
      .join("");
    return `${labelHtml(element)}<select ${ref} id="${controlId(element)}"${hiddenStyle(element)}>${options}</select>`;
  }
  if (element.frame !== undefined) {
    const { name, src } = element.frame;
    return `<iframe ${ref} name="${escapeHtml(name)}" src="${escapeHtml(src)}" title="${escapeHtml(element.name)}"${hiddenStyle(element)}></iframe>`;
  }
  return undefined;
}

export function renderElement(element: PageElement): string {
  const ref = `data-ref="${escapeHtml(element.ref)}"`;
  const name = escapeHtml(element.name);
  if (element.challenge) {
    const token = element.challenge.solved ? CHALLENGE_TOKEN : "";
    return `<div ${ref} role="group" title="${escapeHtml(element.challenge.title)}">${name}<input type="hidden" name="cf-turnstile-response" value="${token}"></div>`;
  }
  const control = controlHtml(element, ref);
  if (control !== undefined) return control;
  switch (element.role) {
    case "heading":
      return `<h1 ${ref}${hiddenStyle(element)}>${name}</h1>`;
    case "textbox":
      return textboxHtml(element, ref);
    case "link": {
      const action = element.action;
      const href = action?.kind === "navigate" || action?.kind === "popup" ? action.url : "#";
      const target = action?.kind === "popup" ? ` target="_blank"` : "";
      return `<a ${ref} href="${escapeHtml(href)}"${target}${hiddenStyle(element)}>${name}</a>`;
    }
    case "button":
      return `<button ${ref}${hiddenStyle(element)}>${name}</button>`;
    case "slider":
      return `<div ${ref} role="slider" tabindex="0" aria-label="${name}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${escapeHtml(element.value)}"></div>`;
    default:
      return `<div ${ref} role="${escapeHtml(element.role)}"${hiddenStyle(element)}>${name}</div>`;
  }
}

export function renderDocument(doc: DocumentModel): string {
  const body = doc.elements
    .map((element) => (element.inShadow ? `<div data-shadow-host="${escapeHtml(element.ref)}"></div>` : renderElement(element)))
    .join("");
  return `<!doctype html><html><head><title>${escapeHtml(doc.title)}</title></head><body>${body}</body></html>`;
}

// The content of each shadow root, keyed by the ref of its element.
export function shadowParts(doc: DocumentModel): Map<string, string> {
  return new Map(doc.elements.filter((element) => element.inShadow).map((element) => [element.ref, renderElement(element)]));
}
