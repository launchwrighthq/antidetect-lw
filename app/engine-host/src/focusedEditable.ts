// The focus check of insertText (agent-input-gaps spec 2.10). The script runs in
// the reserved isolated world, so the page sees no call. It follows the focus
// into open shadow roots and same-origin frames. "frame" means the focus sits
// in a frame whose document the world cannot read, such as a cross-origin one.

import type { EvaluateResult } from "@antidetect/contracts";

export type FocusKind = "editable" | "frame" | "none";

export const FOCUSED_EDITABLE_SCRIPT = `(() => {
  const textTypes = /^(text|search|url|tel|email|password)$/;
  let doc = document;
  for (;;) {
    let active = doc.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    if (!active) return "none";
    const tag = active.localName;
    if (tag === "iframe" || tag === "frame") {
      if (!active.contentDocument) return "frame";
      doc = active.contentDocument;
      continue;
    }
    const usable = !active.disabled && !active.readOnly;
    if (tag === "textarea") return usable ? "editable" : "none";
    if (tag === "input") return usable && textTypes.test(active.type) ? "editable" : "none";
    const editable = active.isContentEditable || active.closest('[contenteditable]:not([contenteditable="false"])') !== null;
    return editable ? "editable" : "none";
  }
})()`;

// A failed or odd answer is an engine fault, so it throws with the answer.
export function focusOf(result: EvaluateResult): FocusKind {
  if (result.ok && (result.json === "editable" || result.json === "frame" || result.json === "none")) return result.json;
  const answer = result.ok ? JSON.stringify(result.json) : `evaluate failed: ${result.error}`;
  throw new Error(`insertText cannot read the focused element (${answer})`);
}
