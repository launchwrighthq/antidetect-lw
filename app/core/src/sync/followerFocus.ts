// The follower's focused element before it types a mirrored text run
// (window-synchronizer spec 2.5). The script runs in the reserved isolated
// world, follows the focus into open shadow roots and same-origin frames, and
// tells a text field and a password field apart. "frame" means the focus sits
// in a frame whose document the world cannot read.

import type { TabId } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";
import type { TextFocus } from "./syncTypes.ts";

export type FollowerFocus = "text" | "password" | "other" | "frame";

const FOCUS_SCRIPT = `(() => {
  const textTypes = /^(text|search|url|tel|email|number|date|datetime-local|month|time|week)$/;
  let doc = document;
  for (;;) {
    let active = doc.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    if (!active) return "other";
    const tag = active.localName;
    if (tag === "iframe" || tag === "frame") {
      if (!active.contentDocument) return "frame";
      doc = active.contentDocument;
      continue;
    }
    if (tag === "input" && active.type === "password") return "password";
    if (tag === "textarea") return "text";
    if (tag === "input") return textTypes.test(active.type) ? "text" : "other";
    return active.isContentEditable ? "text" : "other";
  }
})()`;

export async function readFollowerFocus(controller: EngineController, tab: TabId): Promise<FollowerFocus> {
  const result = await controller.call("evaluate", { script: FOCUS_SCRIPT, world: "isolated", tab });
  const focus = result.ok ? result.json : undefined;
  if (focus === "text" || focus === "password" || focus === "other" || focus === "frame") return focus;
  throw new Error(`the follower cannot read its focused element (${result.ok ? JSON.stringify(result.json) : result.error})`);
}

// Why the follower must not type with this focus, or null when it may. The
// leader's text never comes from a password field, which the engine redacts.
export function focusRefusal(leader: Exclude<TextFocus, "click">, follower: FollowerFocus): string | null {
  if (follower === "password") return "a password field holds focus in the follower, and the leader typed into no password field";
  if (follower === "frame") return "the follower's focus sits in a frame that the check cannot read";
  if (leader === "none" && follower === "text") {
    return "the leader typed with no text field focused, but a text field holds focus in the follower";
  }
  if (leader === "unknown" && follower !== "text") return "the leader typed into a text field, and no text field holds focus in the follower";
  return null;
}
