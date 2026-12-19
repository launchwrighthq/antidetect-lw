// Adapt the engine-host AutomationClient to the MCP EngineController interface
// (spec sections 2.7, D8). The MCP tool handlers call controller.call(method,
// params); this adapter routes each call to the matching AutomationClient method,
// so an input tool runs through the planners with a human path and timing, and
// the injector sends the gesture to the engine (agent-control spec 2.5). An
// extension method passes the gate of extensionEngineGate.ts first. The answer of
// each tab method gains the label of the tab proxy (tab-and-domain-proxy spec 2.9).

import type { AutomationClient } from "@antidetect/engine-host";
import type { EngineController, KeyAction, PointAction } from "@antidetect/mcp";
import type { EngineMethod, EngineParams, EngineResult, Ok, TabInfo } from "@antidetect/contracts";
import { gatedExtensionCall, type ExtensionAutomationEngine } from "./extensionEngineGate.ts";

// The engine methods the MCP tool handlers reach. The session manager owns
// launch and setExtensionPolicy, only the injector sends dispatchGesture, and the
// proxy rules send the three route methods.
type RoutedMethod = Exclude<
  EngineMethod,
  "launch" | "dispatchGesture" | "setExtensionPolicy" | "setProxyRoutes" | "setTabProxy" | "readTabProxyRequests"
>;

// engine is the session, which holds the extension automation state. Absent,
// the controller never refuses an extension method itself. An extension surface
// takes no proxy rule, so labelled runs on the tab methods only.
export function automationController(
  client: AutomationClient,
  engine: { extensionAutomationEngine?: ExtensionAutomationEngine } = {},
  labelled: (tab: TabInfo) => TabInfo = (tab) => tab,
): EngineController {
  async function call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
    const extension = extensionCall(client, method as RoutedMethod, params);
    if (extension) return (await gatedExtensionCall(method, engine, extension)) as EngineResult<M>;
    return routedCall(method, params);
  }

  async function routedCall<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
    const routed = method as Exclude<RoutedMethod, ExtensionMethod>;
    switch (routed) {
      case "navigate": {
        const p = params as EngineParams<"navigate">;
        return (await client.navigate(p.url, { tab: p.tab })) as EngineResult<M>;
      }
      case "snapshot": {
        const p = params as EngineParams<"snapshot">;
        return (await client.snapshot({ tab: p.tab })) as EngineResult<M>;
      }
      case "screenshot": {
        const p = params as EngineParams<"screenshot">;
        return (await client.screenshot(p)) as EngineResult<M>;
      }
      case "click": {
        const p = params as EngineParams<"click">;
        return (await client.click(p.ref, { humanInput: p.humanInput, tab: p.tab })) as EngineResult<M>;
      }
      case "hover": {
        const p = params as EngineParams<"hover">;
        return (await client.hover(p.ref, { humanInput: p.humanInput, tab: p.tab })) as EngineResult<M>;
      }
      case "type": {
        const p = params as EngineParams<"type">;
        return (await client.type(p.ref, p.text, { humanInput: p.humanInput, tab: p.tab })) as EngineResult<M>;
      }
      case "press": {
        const p = params as EngineParams<"press">;
        return (await client.press(p.ref, p.key, { humanInput: p.humanInput, tab: p.tab })) as EngineResult<M>;
      }
      case "scroll": {
        const p = params as EngineParams<"scroll">;
        return (await client.scroll(p.deltaX, p.deltaY, { ref: p.ref, humanInput: p.humanInput, tab: p.tab })) as EngineResult<M>;
      }
      case "readConsole": {
        const p = params as EngineParams<"readConsole">;
        return { messages: await client.readConsole({ tab: p.tab }) } as EngineResult<M>;
      }
      case "readNetwork": {
        const p = params as EngineParams<"readNetwork">;
        return { requests: await client.readNetwork({ tab: p.tab }) } as EngineResult<M>;
      }
      case "evaluate": {
        const p = params as EngineParams<"evaluate">;
        return (await client.evaluate(p.script, p.world, { frameId: p.frameId, tab: p.tab })) as EngineResult<M>;
      }
      case "armFileChooser": {
        const p = params as EngineParams<"armFileChooser">;
        return (await client.armFileChooser(p.paths, { tab: p.tab })) as EngineResult<M>;
      }
      case "fileChooserOutcome": {
        const p = params as EngineParams<"fileChooserOutcome">;
        return (await client.fileChooserOutcome(p.waitMs, { tab: p.tab })) as EngineResult<M>;
      }
      case "dropFiles": {
        // The automation client plans its own path from the viewport edge, so
        // the path in the params is not used.
        const p = params as EngineParams<"dropFiles">;
        return (await client.dropFiles(p.ref, p.paths, { tab: p.tab })) as EngineResult<M>;
      }
      case "getCookies": {
        const p = params as EngineParams<"getCookies">;
        return { cookies: await client.getCookies(p.urls) } as EngineResult<M>;
      }
      case "readFingerprint":
        return (await client.readFingerprint()) as EngineResult<M>;
      case "listTabs":
        return { tabs: (await client.listTabs()).map(labelled) } as EngineResult<M>;
      case "newTab": {
        const p = params as EngineParams<"newTab">;
        return { tab: labelled(await client.newTab({ url: p.url, window: p.window })) } as EngineResult<M>;
      }
      case "closeTab": {
        const p = params as EngineParams<"closeTab">;
        return (await client.closeTab(p.tab)) as EngineResult<M>;
      }
      case "pinTab": {
        const p = params as EngineParams<"pinTab">;
        return { tab: labelled(await client.pinTab(p.tab, p.pinned)) } as EngineResult<M>;
      }
      case "moveTab":
        return { tab: labelled(await client.moveTab(params as EngineParams<"moveTab">)) } as EngineResult<M>;
      case "close":
        return (await client.close()) as EngineResult<M>;
      case "startNetworkCapture":
      case "stopNetworkCapture":
      case "readCapturedRequests":
      case "readResponseBody":
      case "armResponseWait":
      case "responseWaitOutcome":
      case "listFrames":
      case "readFrameEvents":
      case "readLoadState":
      case "waitForLoadState":
      case "setCookies":
      case "clearCookies":
      case "setDialogPolicy":
      case "readDialogs":
      case "startInputCapture":
      case "readInputEvents":
      case "stopInputCapture":
      case "goHistory":
      case "getWindowBounds":
      case "setWindowBounds":
      case "setDesktopPresence":
      case "activateWindow":
      case "setOneWindow":
      case "setProfileBarKeys":
      case "readProfileBarKeys":
      case "loadExtensions":
      case "setDownloadPolicy":
      case "clearDownloadPolicy":
      case "startDownload":
      case "readDownloads":
      case "readDownloadBody":
      case "waitForDownload":
      case "cancelDownload":
        return (await client.direct(routed, params as EngineParams<typeof routed>)) as EngineResult<M>;
      default: {
        const never: never = routed;
        throw new Error(`automation controller cannot route ${String(never)}`);
      }
    }
  }
  return { call, pointAt: (action) => pointAt(client, action), keyboard: (action) => keyboard(client, action) };
}

type ExtensionMethod =
  | "setExtensionAutomation"
  | "listExtensions"
  | "runExtensionAction"
  | "openExtensionPage"
  | "openExtensionSidePanel"
  | "evaluateExtensionBackground"
  | "readExtensionPrompts"
  | "answerExtensionPrompt"
  | "setExtensionSiteAccess"
  | "runExtensionCommand"
  | "listExtensionMenuItems"
  | "runExtensionMenuItem"
  | "unloadExtensions";

// The call of an extension method, or null for any other method.
function extensionCall(client: AutomationClient, method: RoutedMethod, params: unknown): (() => Promise<unknown>) | null {
  switch (method) {
    case "setExtensionAutomation": {
      const p = params as EngineParams<"setExtensionAutomation">;
      return async () => ({ enabled: await client.setExtensionAutomation(p.enabled) });
    }
    case "listExtensions":
      return async () => ({ extensions: await client.listExtensions() });
    case "runExtensionAction":
      return () => client.runExtensionAction(params as EngineParams<"runExtensionAction">);
    case "openExtensionPage":
      return async () => ({ tab: await client.openExtensionPage(params as EngineParams<"openExtensionPage">) });
    case "openExtensionSidePanel":
      return async () => ({ tab: await client.openExtensionSidePanel(params as EngineParams<"openExtensionSidePanel">) });
    case "evaluateExtensionBackground":
      return () => client.evaluateExtensionBackground(params as EngineParams<"evaluateExtensionBackground">);
    case "readExtensionPrompts":
      return async () => ({ prompts: await client.readExtensionPrompts() });
    case "answerExtensionPrompt": {
      const p = params as EngineParams<"answerExtensionPrompt">;
      return async () => ({ accepted: await client.answerExtensionPrompt(p.id, p.accept) });
    }
    case "setExtensionSiteAccess":
      return async () => ({ access: await client.setExtensionSiteAccess(params as EngineParams<"setExtensionSiteAccess">) });
    case "runExtensionCommand": {
      const { tab, ...p } = params as EngineParams<"runExtensionCommand">;
      return () => client.runExtensionCommand(p, { tab });
    }
    case "listExtensionMenuItems": {
      const { tab, ...p } = params as EngineParams<"listExtensionMenuItems">;
      return async () => ({ items: await client.listExtensionMenuItems(p, { tab }) });
    }
    case "runExtensionMenuItem": {
      const { tab, ...p } = params as EngineParams<"runExtensionMenuItem">;
      return () => client.runExtensionMenuItem(p, { tab });
    }
    case "unloadExtensions":
      return () => client.unloadExtensions((params as EngineParams<"unloadExtensions">).ids);
    default:
      return null;
  }
}

function pointAt(client: AutomationClient, action: PointAction): Promise<Ok> {
  const target = { tab: action.tab };
  if (action.kind === "down" || action.kind === "up") {
    const at = action.x === undefined || action.y === undefined ? undefined : { x: action.x, y: action.y };
    return action.kind === "down" ? client.mouseDown(at, action.button, target) : client.mouseUp(at, action.button, target);
  }
  const at = { x: action.x, y: action.y };
  switch (action.kind) {
    case "move":
      return client.mouseMove(at, target);
    case "click":
      return client.clickAt(at, action.button, { ...target, modifiers: action.modifiers });
    case "doubleClick":
      return client.doubleClickAt(at, action.button, { ...target, modifiers: action.modifiers });
    case "drag":
      return client.dragBetween(at, { x: action.toX, y: action.toY }, action.button, { ...target, modifiers: action.modifiers, via: action.via });
    case "hold":
      return client.pressAndHold(at, action.durationMs, action.button, target);
    case "pinch":
      return client.pinch(at, action.scale, action.durationMs, target);
    case "rotate":
      return client.rotate(at, action.degrees, action.durationMs, target);
  }
}

function keyboard(client: AutomationClient, action: KeyAction): Promise<Ok> {
  const target = { tab: action.tab };
  switch (action.kind) {
    case "type":
      return client.keyboardType(action.text, target);
    case "press":
      return client.keyboardPress(action.key, { ...target, modifiers: action.modifiers });
    case "down":
      return client.keyDown(action.key, target);
    case "up":
      return client.keyUp(action.key, target);
    case "insertText":
      return client.insertText(action.text, target);
  }
}
