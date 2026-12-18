// The extension automation methods of the fake engine (extension-automation
// spec 2.2 to 2.8). Each launch starts with the switch off. While it is off,
// every method but unloadExtensions fails with extension_automation_off and
// TabSet hides each extension surface. A popup and a panel are FakeTabs of TabSet, so every tab
// method drives them.

import {
  EXTENSION_BACKGROUND_CONTEXTS,
  EXTENSION_SITE_ACCESS,
  UNKNOWN_METHOD_CODE,
  type EngineExtensionInfo,
  type EvaluateExtensionBackgroundParams,
  type EvaluateResult,
  type ExtensionMenuItem,
  type ExtensionMenuPoint,
  type ExtensionPrompt,
  type ExtensionSiteAccess,
  type OpenExtensionPageParams,
  type OpenExtensionSidePanelParams,
  type RunExtensionActionParams,
  type RunExtensionActionResult,
  type RunExtensionCommandParams,
  type RunExtensionMenuItemParams,
  type SetExtensionSiteAccessParams,
  type TabId,
  type TabTarget,
  type UnloadExtensionsParams,
  type UnloadExtensionsResult,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { chromeApi, newExtensionState, runInWorker, type ExtensionState } from "./extensionRuntime.ts";
import type { HeldExtension, LoadedExtensions } from "./loadedExtensions.ts";
import { evaluateOnPage } from "./pageDom.ts";
import { findDocument, hitTest, type DocumentModel } from "./pageModel.ts";
import { buildPage } from "./pageFixtures.ts";
import type { FakeTab, TabSet } from "./tabs.ts";

// The one menu item of an extension with the contextMenus permission, until a
// test sets others with setMenuItems.
export const FAKE_MENU_ITEM_ID = "fake-menu-item";
// The page of the offscreen document of an extension with the offscreen
// permission.
export const FAKE_OFFSCREEN_PATH = "offscreen.html";

// Test-only requests, not in ENGINE_METHODS: an extension page asks for
// permissions, and an extension opens a window.
export const FAKE_EXTENSION_PERMISSION_REQUEST_METHOD = "fakeExtensionPermissionRequest";
export const FAKE_OPEN_EXTENSION_WINDOW_METHOD = "fakeOpenExtensionWindow";

const ACTION_COMMANDS: ReadonlySet<string> = new Set(["_execute_action", "_execute_browser_action", "_execute_page_action"]);

// What an extension received, for a test to read. tab is the tab of the
// activeTab grant or of the event.
export type ExtensionActivity =
  | { event: "action.onClicked" | "action.popup"; extensionId: string; tab: TabId }
  | { event: "commands.onCommand"; extensionId: string; command: string; tab: TabId }
  | { event: "contextMenus.onClicked"; extensionId: string; item: string; tab: TabId; frameId: string; pageUrl: string; linkUrl?: string };

export interface PermissionRequest {
  permissions?: string[];
  origins?: string[];
}

export interface ExtensionAutomationDeps {
  tabs: TabSet;
  extensions: LoadedExtensions;
  now: () => number;
  // False: every method answers unknown_method, as an engine build before
  // the spec.
  available: boolean;
  requireLaunched: () => void;
  // The named tab or the default tab, through the switch check of TabSet.
  tab: (id: TabId | undefined) => FakeTab;
  load: (tab: FakeTab, url: string) => void;
}

function extensionUrl(id: string, path: string): string {
  return `chrome-extension://${id}/${path}`;
}

// The path rule of spec 2.4: relative, with no "..", ":" or "\".
function isSafePath(path: string): boolean {
  return path !== "" && !path.startsWith("/") && !path.includes("..") && !path.includes(":") && !path.includes("\\");
}

function requireText(value: unknown, name: string): string {
  if (typeof value !== "string" || value === "") throw new EngineRpcError("invalid_params", `${name} must be a non-empty string`);
  return value;
}

function requireBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new EngineRpcError("invalid_params", `${name} must be a boolean`);
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string): T {
  if (!allowed.includes(value as T)) throw new EngineRpcError("invalid_params", `${name} must be one of ${allowed.join(", ")}`);
  return value as T;
}

function httpOrigin(url: unknown): string {
  const parsed = typeof url === "string" && URL.canParse(url) ? new URL(url) : undefined;
  if (parsed?.protocol === "http:" || parsed?.protocol === "https:") return parsed.origin;
  throw new EngineRpcError("invalid_url", `on_site needs the http or https url of the site, got ${String(url)}`);
}

export class ExtensionAutomation {
  private readonly states = new Map<string, ExtensionState>();
  private prompts: ExtensionPrompt[] = [];
  private promptCount = 0;
  private readonly disabledActions = new Set<string>();
  private readonly menuItems = new Map<string, ExtensionMenuItem[]>();
  readonly activity: ExtensionActivity[] = [];

  constructor(private readonly deps: ExtensionAutomationDeps) {}

  // A launch and a close: the switch goes off, prompts close and workers stop.
  // Storage, grants and site access stay with the profile.
  reset(): void {
    this.deps.tabs.extensionsDriven = false;
    this.prompts = [];
    for (const state of this.states.values()) state.workerRunning = false;
  }

  setEnabled(params: { enabled: boolean }): { enabled: boolean } {
    this.requireAvailable();
    this.deps.requireLaunched();
    this.deps.tabs.extensionsDriven = requireBoolean(params?.enabled, "enabled");
    return { enabled: this.deps.tabs.extensionsDriven };
  }

  list(): { extensions: EngineExtensionInfo[] } {
    this.requireOn();
    return { extensions: this.deps.extensions.held().map((extension) => this.info(extension)) };
  }

  runAction(params: RunExtensionActionParams): RunExtensionActionResult {
    this.requireOn();
    const extension = this.loaded(params?.extension);
    const { action } = extension.manifest;
    if (action === null) throw new EngineRpcError("no_action", `${extension.id} has no toolbar action`);
    const { tabs } = this.deps;
    const windowId = tabs.toolbarWindow(params.window);
    const granted = tabs.activeTabOf(windowId);
    if (this.disabledActions.has(extension.id)) {
      throw new EngineRpcError("action_disabled", `the action of ${extension.id} is off for ${granted.id}`);
    }
    if (action.popupPath === null) {
      this.activity.push({ event: "action.onClicked", extensionId: extension.id, tab: granted.id });
      return { outcome: "clicked" };
    }
    const popup = tabs.openSurface("extension_popup", extension.id, windowId);
    this.deps.load(popup, extensionUrl(extension.id, action.popupPath));
    this.activity.push({ event: "action.popup", extensionId: extension.id, tab: granted.id });
    return { outcome: "popup", tab: popup.id };
  }

  openPage(params: OpenExtensionPageParams): { tab: TabId } {
    this.requireOn();
    const extension = this.loaded(params?.extension);
    const inWindow = params.window === undefined ? true : requireBoolean(params.window, "window");
    let path = extension.manifest.optionsPath;
    if (params.path !== undefined) {
      if (typeof params.path !== "string" || !isSafePath(params.path)) {
        throw new EngineRpcError("invalid_extension_path", `${String(params.path)} is not a relative path inside the extension`);
      }
      path = params.path;
    }
    if (path === null) throw new EngineRpcError("no_options_page", `${extension.id} has no options page`);
    const tab = this.deps.tabs.open(inWindow);
    this.deps.load(tab, extensionUrl(extension.id, path));
    return { tab: tab.id };
  }

  // A second call for the panel that shows answers its id.
  openSidePanel(params: OpenExtensionSidePanelParams): { tab: TabId } {
    this.requireOn();
    const extension = this.loaded(params?.extension);
    const path = extension.manifest.sidePanelPath;
    if (path === null) throw new EngineRpcError("no_side_panel", `${extension.id} has no side panel`);
    const { tabs } = this.deps;
    const windowId = tabs.toolbarWindow(params.window);
    const shown = tabs.surfaceOf(windowId, "side_panel");
    if (shown?.surface?.extensionId === extension.id) return { tab: shown.id };
    const panel = tabs.openSurface("side_panel", extension.id, windowId);
    this.deps.load(panel, extensionUrl(extension.id, path));
    return { tab: panel.id };
  }

  evaluateBackground(params: EvaluateExtensionBackgroundParams): Promise<EvaluateResult> {
    this.requireOn();
    const extension = this.loaded(params?.extension);
    const script = requireText(params.script, "script");
    const context = oneOf(params.context ?? "worker", EXTENSION_BACKGROUND_CONTEXTS, "context");
    const state = this.stateOf(extension.id);
    if (context === "offscreen") {
      if (!extension.manifest.permissions.includes("offscreen")) {
        throw new EngineRpcError("no_offscreen_document", `${extension.id} has no offscreen document`);
      }
      const page = buildPage(extensionUrl(extension.id, FAKE_OFFSCREEN_PATH));
      return evaluateOnPage(page, page, script, "main", { chrome: chromeApi(extension, state) });
    }
    if (!extension.manifest.worker) throw new EngineRpcError("no_worker", `${extension.id} has no background worker`);
    if (!state.workerRunning) {
      state.workerRunning = true;
      state.workerStarts += 1;
    }
    return runInWorker(extension, state, script);
  }

  readPrompts(): { prompts: ExtensionPrompt[] } {
    this.requireOn();
    return { prompts: this.prompts.map((prompt) => structuredClone(prompt)) };
  }

  answerPrompt(params: { id: string; accept: boolean }): { accepted: boolean } {
    this.requireOn();
    const id = requireText(params?.id, "id");
    const accept = requireBoolean(params.accept, "accept");
    const prompt = this.prompts.find((candidate) => candidate.id === id);
    if (!prompt) throw new EngineRpcError("no_prompt", `no open prompt ${id}`);
    this.prompts = this.prompts.filter((candidate) => candidate !== prompt);
    if (accept) {
      const state = this.stateOf(prompt.extensionId);
      for (const permission of prompt.permissions) state.grantedPermissions.add(permission);
      for (const origin of prompt.origins) state.grantedOrigins.add(origin);
    }
    return { accepted: accept };
  }

  setSiteAccess(params: SetExtensionSiteAccessParams): { access: ExtensionSiteAccess } {
    this.requireOn();
    const extension = this.loaded(params?.extension);
    const access = oneOf(params.access, EXTENSION_SITE_ACCESS, "access");
    if (extension.manifest.hostPermissions.length === 0) {
      throw new EngineRpcError("no_host_permissions", `${extension.id} asks for no host permissions`);
    }
    const site = access === "on_site" ? httpOrigin(params.url) : undefined;
    const state = this.stateOf(extension.id);
    state.access = access;
    if (site === undefined) delete state.site;
    else state.site = site;
    return { access };
  }

  runCommand(params: RunExtensionCommandParams & TabTarget): { ran: true } {
    this.requireOn();
    const extension = this.loaded(params?.extension);
    const command = requireText(params.command, "command");
    const tab = this.deps.tab(params.tab);
    if (!extension.manifest.commands.some((candidate) => candidate.name === command)) {
      throw new EngineRpcError("unknown_command", `${extension.id} has no command ${command}`);
    }
    if (ACTION_COMMANDS.has(command)) {
      this.runAction({ extension: extension.id, window: tab.windowId });
    } else {
      this.activity.push({ event: "commands.onCommand", extensionId: extension.id, command, tab: tab.id });
    }
    return { ran: true };
  }

  listMenuItems(params: ExtensionMenuPoint & TabTarget): { items: ExtensionMenuItem[] } {
    this.requireOn();
    this.menuAt(params);
    return { items: this.allMenuItems().map((item) => ({ ...item })) };
  }

  runMenuItem(params: RunExtensionMenuItemParams & TabTarget): { ran: true } {
    this.requireOn();
    const { tab, doc, linkUrl } = this.menuAt(params);
    const extensionId = requireText(params.extension, "extension");
    const itemId = requireText(params.item, "item");
    const item = this.allMenuItems().find((candidate) => candidate.extensionId === extensionId && candidate.id === itemId);
    if (!item) throw new EngineRpcError("unknown_menu_item", `the menu has no item ${itemId} of ${extensionId}`);
    if (!item.enabled || item.type === "separator") throw new EngineRpcError("item_disabled", `item ${itemId} of ${extensionId} is disabled`);
    this.activity.push({
      event: "contextMenus.onClicked",
      extensionId,
      item: itemId,
      tab: tab.id,
      frameId: doc.frameId,
      pageUrl: doc.url,
      ...(linkUrl === undefined ? {} : { linkUrl }),
    });
    return { ran: true };
  }

  // Each id leaves the engine with its surfaces, prompts and running worker.
  // Its storage and grants stay, as the data of an extension does. It runs with
  // the switch off: the core unloads an extension that leaves the launch set (D15).
  unload(params: UnloadExtensionsParams): UnloadExtensionsResult {
    this.requireAvailable();
    this.deps.requireLaunched();
    if (!Array.isArray(params?.ids) || !params.ids.every((id) => typeof id === "string" && id !== "")) {
      throw new EngineRpcError("invalid_params", "ids must be a list of extension ids");
    }
    const result: UnloadExtensionsResult = { unloaded: [], failed: [] };
    for (const id of params.ids) {
      if (this.deps.extensions.failUnloads) {
        result.failed.push({ id, reason: `the fake engine refuses to unload ${id}` });
        continue;
      }
      if (!this.deps.extensions.unload(id)) {
        result.failed.push({ id, reason: `the engine holds no extension ${id}` });
        continue;
      }
      this.deps.tabs.closeExtension(id);
      this.prompts = this.prompts.filter((prompt) => prompt.extensionId !== id);
      const state = this.states.get(id);
      if (state) state.workerRunning = false;
      result.unloaded.push(id);
    }
    return result;
  }

  // The chrome object of the main world of an extension surface. A web tab, an
  // unloaded extension and the switch off give none.
  pageGlobals(tab: FakeTab): Record<string, unknown> {
    const extensionId = this.deps.tabs.extensionIdOf(tab);
    const extension = extensionId === undefined ? undefined : this.deps.extensions.find(extensionId);
    if (!this.deps.tabs.extensionsDriven || extension === undefined) return {};
    return { chrome: chromeApi(extension, this.stateOf(extension.id)) };
  }

  // Test hooks: what a person or an extension does.

  // An extension page calls chrome.permissions.request. The prompt shows
  // whatever the switch is.
  requestPermissions(extensionId: string, request: PermissionRequest): { id: string } {
    this.requireAvailable();
    this.deps.requireLaunched();
    const extension = this.loaded(extensionId);
    this.promptCount += 1;
    const prompt: ExtensionPrompt = {
      id: `prompt-${this.promptCount}`,
      extensionId: extension.id,
      kind: "permissions",
      permissions: [...(request.permissions ?? [])],
      origins: [...(request.origins ?? [])],
      since: new Date(this.deps.now()).toISOString(),
    };
    this.prompts.push(prompt);
    return { id: prompt.id };
  }

  // chrome.action.disable or enable for every tab.
  setActionEnabled(extensionId: string, enabled: boolean): void {
    if (enabled) this.disabledActions.delete(extensionId);
    else this.disabledActions.add(extensionId);
  }

  // The items that chrome.contextMenus.create made, replacing the default item.
  setMenuItems(extensionId: string, items: Omit<ExtensionMenuItem, "extensionId">[]): void {
    this.menuItems.set(extensionId, items.map((item) => ({ ...item, extensionId })));
  }

  // The worker stops after 30 s idle, as in Chromium.
  stopWorker(extensionId: string): void {
    this.stateOf(extensionId).workerRunning = false;
  }

  workerStarts(extensionId: string): number {
    return this.states.get(extensionId)?.workerStarts ?? 0;
  }

  private info(extension: HeldExtension): EngineExtensionInfo {
    const { manifest } = extension;
    return {
      id: extension.id,
      name: manifest.name,
      version: manifest.version,
      manifestVersion: manifest.manifestVersion,
      action: manifest.action === null ? null : { title: manifest.action.title, popup: manifest.action.popup },
      sidePanel: manifest.sidePanelPath !== null,
      worker: manifest.worker,
      optionsPage: manifest.optionsPath !== null,
      commands: manifest.commands.map((command) => ({ ...command })),
      siteAccess: manifest.hostPermissions.length === 0 ? null : this.stateOf(extension.id).access,
    };
  }

  // The menu of a right click at the point. A point outside the viewport opens
  // no menu.
  private menuAt(params: ExtensionMenuPoint & TabTarget): { tab: FakeTab; doc: DocumentModel; linkUrl?: string } {
    const tab = this.deps.tab(params?.tab);
    const { x, y } = params;
    if (![x, y].every((value) => typeof value === "number" && Number.isFinite(value))) {
      throw new EngineRpcError("invalid_params", "x and y must be numbers of CSS pixels");
    }
    const { page } = tab;
    if (x < 0 || y < 0 || x >= page.viewport.width || y >= page.viewport.height) {
      throw new EngineRpcError("no_menu", `no context menu opens at ${x},${y} in ${tab.id}`);
    }
    const hit = hitTest(page, { x, y });
    const doc = params.frameId === undefined ? (hit?.doc ?? page) : findDocument(page, params.frameId);
    if (!doc) throw new EngineRpcError("no_such_frame", `no frame ${params.frameId} in ${tab.id}`);
    const action = hit?.element.role === "link" ? hit.element.action : undefined;
    const href = action?.kind === "navigate" || action?.kind === "popup" ? action.url : undefined;
    const linkUrl = href !== undefined && URL.canParse(href, doc.url) ? new URL(href, doc.url).toString() : undefined;
    return linkUrl === undefined ? { tab, doc } : { tab, doc, linkUrl };
  }

  private allMenuItems(): ExtensionMenuItem[] {
    return this.deps.extensions.held().flatMap((extension) => {
      const set = this.menuItems.get(extension.id);
      if (set) return set;
      if (!extension.manifest.permissions.includes("contextMenus")) return [];
      return [{ extensionId: extension.id, id: FAKE_MENU_ITEM_ID, parentId: null, title: extension.manifest.name, type: "normal", checked: false, enabled: true }];
    });
  }

  private loaded(id: unknown): HeldExtension {
    const extension = this.deps.extensions.find(requireText(id, "extension"));
    if (!extension) throw new EngineRpcError("extension_not_loaded", `extension ${String(id)} is not loaded in this profile`);
    return extension;
  }

  private stateOf(extensionId: string): ExtensionState {
    let state = this.states.get(extensionId);
    if (!state) {
      state = newExtensionState();
      this.states.set(extensionId, state);
    }
    return state;
  }

  private requireAvailable(): void {
    if (!this.deps.available) throw new EngineRpcError(UNKNOWN_METHOD_CODE, "unknown method: this engine has no extension automation");
  }

  private requireOn(): void {
    this.requireAvailable();
    this.deps.requireLaunched();
    if (!this.deps.tabs.extensionsDriven) {
      throw new EngineRpcError(
        "extension_automation_off",
        "extension automation is off: turn on Let agents drive extensions in the Automation group of the profile",
      );
    }
  }
}
