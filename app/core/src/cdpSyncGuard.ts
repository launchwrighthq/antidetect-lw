// A sync refuses script input on its leader and its followers (window-synchronizer
// spec 1.4, D14). The refused methods are the CDP side of INPUT_TOOLS in
// app/mcp/src/inputTools.ts: pointer, key, touch, drag and text input, file
// inputs, navigation, tab open and close, and dialog answers. The guard is the
// one the tool dispatcher reads, so the MCP path and the CDP path agree.

import type { InputGuard } from "@antidetect/mcp";
import type { CdpInterceptor } from "./cdpBridge.ts";
import { REFUSED_CODE } from "./cdpMethodGuard.ts";

const SYNC_REFUSED_METHODS: ReadonlySet<string> = new Set([
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.dispatchTouchEvent",
  "Input.dispatchDragEvent",
  "Input.insertText",
  "Input.imeSetComposition",
  "Input.emulateTouchFromMouseEvent",
  "Input.synthesizeScrollGesture",
  "Input.synthesizeTapGesture",
  "Input.synthesizePinchGesture",
  "DOM.setFileInputFiles",
  "Page.navigate",
  "Page.reload",
  "Page.navigateToHistoryEntry",
  "Target.createTarget",
  "Target.closeTarget",
  "Page.close",
  "Page.handleJavaScriptDialog",
]);

export function isSyncRefusedMethod(method: string): boolean {
  return SYNC_REFUSED_METHODS.has(method);
}

export function cdpSyncGuard(profileId: string, guard: InputGuard): CdpInterceptor {
  return (request) => {
    if (!isSyncRefusedMethod(request.method)) return null;
    const sync = guard(profileId);
    if (!sync) return null;
    return {
      error: {
        code: REFUSED_CODE,
        message: `${request.method} is refused with sync_active: a sync led by ${sync.leaderName} drives this profile. Stop the sync to send input.`,
      },
    };
  };
}
