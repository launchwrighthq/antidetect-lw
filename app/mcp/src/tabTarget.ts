// Bind a controller to one tab (agent-control spec 2.13). The bound controller
// puts the tab into the params of every tab-scoped engine method and into each
// pointAt and keyboard action. Profile-wide methods (getCookies, setCookies,
// clearCookies, readFingerprint, listTabs, newTab, closeTab, pinTab, moveTab)
// go out as the handler wrote them.

import type { EngineMethod, EngineParams, EngineResult, TabId } from "@antidetect/contracts";
import type { EngineController } from "./engineController.ts";
import { ToolError } from "./toolResults.ts";

const TAB_SCOPED_METHODS: ReadonlySet<EngineMethod> = new Set<EngineMethod>([
  "navigate",
  "snapshot",
  "screenshot",
  "click",
  "hover",
  "type",
  "press",
  "scroll",
  "readConsole",
  "readNetwork",
  "evaluate",
  "dispatchGesture",
  "armFileChooser",
  "fileChooserOutcome",
  "dropFiles",
  "startNetworkCapture",
  "stopNetworkCapture",
  "readCapturedRequests",
  "readResponseBody",
  "armResponseWait",
  "responseWaitOutcome",
  "listFrames",
  "readFrameEvents",
  "readLoadState",
  "waitForLoadState",
  "setDialogPolicy",
  "readDialogs",
  "goHistory",
  "runExtensionCommand",
  "listExtensionMenuItems",
  "runExtensionMenuItem",
  "setDownloadPolicy",
  "clearDownloadPolicy",
  "startDownload",
  "readDownloads",
  "readDownloadBody",
  "waitForDownload",
  "cancelDownload",
]);

export function isTabScopedMethod(method: EngineMethod): boolean {
  return TAB_SCOPED_METHODS.has(method);
}

export function onTab(controller: EngineController, tab: TabId): EngineController {
  return {
    call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
      const targeted = isTabScopedMethod(method) ? ({ ...params, tab } as EngineParams<M>) : params;
      return controller.call(method, targeted);
    },
    pointAt: (action) => controller.pointAt({ ...action, tab }),
    keyboard: (action) => controller.keyboard({ ...action, tab }),
  };
}

// The id of the tab a call with no tab drives. A tool resolves it once at its
// start, so every engine call of the tool stays on that tab even when another
// agent opens or closes a tab meanwhile. A listTabs error goes up as it is.
export async function resolveDefaultTab(controller: EngineController): Promise<TabId> {
  const { tabs } = await controller.call("listTabs", {});
  const found = tabs.find((tab) => tab.default);
  // A window whose active tab shows an extension page holds no default tab
  // (extension-automation spec D4), as after an extension opens its onboarding page.
  if (!found) {
    throw new ToolError(
      "no_such_tab",
      `no tab is the default among ${tabs.length} tabs: the active tab of each window shows an extension page. ` +
        "Name a tab from list_tabs, or close the extension page with close_tab.",
    );
  }
  return found.id;
}
