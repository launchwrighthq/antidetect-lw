// The extensions of FakeSession, kept as the fake engine keeps them (extension-automation spec).
// The switch starts off, as on a new profile: every extension tool throws ExtensionAutomationOff,
// and list_tabs hides the extension surfaces. addExtension scripts an extension, and the tools open
// its surfaces in the tab set. install_extension takes the id of a scripted extension.
// evaluate_extension_background needs an answer.

import type { ToolArgs } from "./driver.ts";
import {
  ExtensionAutomationOff,
  ExtensionNotInLibrary,
  ExtensionNotLoaded,
  InvalidExtensionPath,
  InvalidUrl,
  ItemDisabled,
  NoAction,
  NoHostPermissions,
  NoOptionsPage,
  NoPrompt,
  NoSidePanel,
  NoWorker,
  TimeoutError,
  UnknownCommand,
  UnknownMenuItem,
} from "./errors.ts";
import type { Handler } from "./fake_answers.ts";
import type { FakeTabSet } from "./fake_tabs.ts";
import type { ExtensionEntry, ExtensionMenuItem, ExtensionPrompt, TabInfo, TabKind } from "./types/results.ts";

// The surface kinds that open in a window. A popup and a side panel show beside its tabs.
const WINDOW_KINDS: readonly TabKind[] = ["extension_page", "extension_window"];

/** A surface that the next matching wait_for_extension_surface opens. */
export interface QueuedSurface {
  extensionId: string;
  kind: TabKind;
  url: string;
}

export class FakeExtensions {
  automation = false;
  readonly entries = new Map<string, ExtensionEntry>();
  readonly permissions = new Map<string, string[]>();
  readonly prompts: ExtensionPrompt[] = [];
  readonly menuItems: ExtensionMenuItem[] = [];
  readonly queued: QueuedSurface[] = [];
  readonly #tabSet: FakeTabSet;

  constructor(tabSet: FakeTabSet) {
    this.#tabSet = tabSet;
  }

  tools(): Record<string, Handler> {
    const tools: Record<string, Handler> = {
      list_extensions: () => ({ extensions: [...this.entries.values()].map((entry) => ({ ...entry })) }),
      install_extension: (args) => this.#install(args),
      set_extension_enabled: (args) => this.#setEnabled(args),
      remove_extension_data: (args) => {
        this.#inLibrary(String(args.extension));
        return { removesAt: "next_launch" };
      },
      click_extension_action: (args) => this.#clickAction(args),
      open_extension_page: (args) => this.#openPage(args),
      open_extension_side_panel: (args) => this.#openSidePanel(args),
      wait_for_extension_surface: (args) => this.#waitForSurface(args),
      evaluate_extension_background: (args) => this.#evaluateBackground(args),
      read_extension_prompts: () => ({ prompts: [...this.prompts] }),
      answer_extension_prompt: (args) => this.#answerPrompt(args),
      set_extension_site_access: (args) => this.#setSiteAccess(args),
      run_extension_command: (args) => this.#runCommand(args),
      list_extension_menu_items: () => ({ items: [...this.menuItems] }),
      run_extension_menu_item: (args) => this.#runMenuItem(args),
    };
    return Object.fromEntries(Object.entries(tools).map(([name, handler]) => [name, this.#gated(handler)]));
  }

  #gated(handler: Handler): Handler {
    return (args) => {
      if (!this.automation) {
        const message = 'the extension switch of this profile is off: turn on "Let agents drive extensions" in the Automation group';
        throw new ExtensionAutomationOff("extension_automation_off", message, 422);
      }
      return handler(args);
    };
  }

  #inLibrary(extensionId: string): ExtensionEntry {
    const entry = this.entries.get(extensionId);
    if (entry === undefined) throw new ExtensionNotInLibrary("extension_not_in_library", `no extension ${extensionId} in the library`, 422);
    return entry;
  }

  #loaded(extensionId: string): ExtensionEntry {
    const entry = this.entries.get(extensionId);
    if (entry === undefined || !entry.loaded) throw new ExtensionNotLoaded("extension_not_loaded", `extension ${extensionId} is not loaded`, 422);
    return entry;
  }

  #url(extensionId: string, path: string): string {
    return `chrome-extension://${extensionId}/${path}`;
  }

  #install(args: ToolArgs): unknown {
    const entry = this.entries.get(String(args.source));
    if (entry === undefined) return undefined;
    Object.assign(entry, { loaded: true, inLaunchSet: true, source: "profile" });
    return { entry: { ...entry }, permissions: [...(this.permissions.get(entry.id) ?? [])] };
  }

  #setEnabled(args: ToolArgs): ExtensionEntry {
    const entry = this.#inLibrary(String(args.extension));
    const enabled = Boolean(args.enabled);
    Object.assign(entry, { loaded: enabled, inLaunchSet: enabled, source: enabled ? "profile" : null });
    if (!enabled) this.#tabSet.closeExtension(entry.id);
    return { ...entry };
  }

  #clickAction(args: ToolArgs): unknown {
    const entry = this.#loaded(String(args.extension));
    if (entry.action === null) throw new NoAction("no_action", `extension ${entry.id} has no action`, 422);
    if (!entry.action.popup) return { outcome: "clicked" };
    const page = this.#tabSet.openBeside("extension_popup", entry.id, args.window as string | undefined);
    page.state.commit(this.#url(entry.id, "popup.html"), 200);
    return { outcome: "popup", tab: page.tabId };
  }

  #openPage(args: ToolArgs): unknown {
    const entry = this.#loaded(String(args.extension));
    let path = args.path as string | undefined;
    if (path === undefined) {
      if (!entry.optionsPage) throw new NoOptionsPage("no_options_page", `extension ${entry.id} has no options page`, 422);
      path = "options.html";
    } else if (path.startsWith("/") || ["..", ":", "\\"].some((part) => path!.includes(part))) {
      throw new InvalidExtensionPath("invalid_extension_path", `${JSON.stringify(path)} is not a relative extension path`, 422);
    }
    const page = this.#tabSet.open(Boolean(args.window ?? true), "extension_page", entry.id);
    page.state.commit(this.#url(entry.id, path), 200);
    return { tab: page.tabId };
  }

  #openSidePanel(args: ToolArgs): unknown {
    const entry = this.#loaded(String(args.extension));
    if (!entry.sidePanel) throw new NoSidePanel("no_side_panel", `extension ${entry.id} has no panel`, 422);
    const page = this.#tabSet.openBeside("side_panel", entry.id, args.window as string | undefined);
    page.state.commit(this.#url(entry.id, "panel.html"), 200);
    return { tab: page.tabId };
  }

  #waitForSurface(args: ToolArgs): TabInfo {
    const index = this.queued.findIndex(
      (queued) => (args.extension ?? queued.extensionId) === queued.extensionId && (args.kind ?? queued.kind) === queued.kind,
    );
    if (index < 0) throw new TimeoutError("timeout", "no new extension surface opened", 408);
    const [queued] = this.queued.splice(index, 1) as [QueuedSurface];
    const page = WINDOW_KINDS.includes(queued.kind)
      ? this.#tabSet.open(true, queued.kind, queued.extensionId)
      : this.#tabSet.openBeside(queued.kind, queued.extensionId, undefined);
    page.state.commit(queued.url, 200);
    return this.#tabSet.info(page.tabId);
  }

  #evaluateBackground(args: ToolArgs): undefined {
    const entry = this.#loaded(String(args.extension));
    if ((args.context ?? "worker") === "worker" && !entry.worker) throw new NoWorker("no_worker", `extension ${entry.id} has no worker`, 422);
    return undefined;
  }

  #answerPrompt(args: ToolArgs): unknown {
    const index = this.prompts.findIndex((prompt) => prompt.id === args.id);
    if (index < 0) throw new NoPrompt("no_prompt", `no open prompt ${String(args.id)}`, 422);
    this.prompts.splice(index, 1);
    return { accepted: Boolean(args.accept) };
  }

  #setSiteAccess(args: ToolArgs): unknown {
    const entry = this.#loaded(String(args.extension));
    if (entry.siteAccess === null) throw new NoHostPermissions("no_host_permissions", `extension ${entry.id} asks for no host access`, 422);
    if (args.access === "on_site" && !args.url) throw new InvalidUrl("invalid_url", "access on_site needs the url of the site", 422);
    entry.siteAccess = args.access as ExtensionEntry["siteAccess"];
    return { access: args.access };
  }

  #runCommand(args: ToolArgs): unknown {
    const entry = this.#loaded(String(args.extension));
    const names = new Set(["_execute_action", ...entry.commands.map((command) => command.name)]);
    if (!names.has(String(args.command))) {
      throw new UnknownCommand("unknown_command", `extension ${entry.id} has no command ${String(args.command)}`, 422);
    }
    return { ran: true };
  }

  #runMenuItem(args: ToolArgs): unknown {
    const item = this.menuItems.find((found) => found.extensionId === args.extension && found.id === args.item);
    if (item === undefined) throw new UnknownMenuItem("unknown_menu_item", `the menu has no item ${String(args.item)}`, 422);
    if (!item.enabled) throw new ItemDisabled("item_disabled", `${item.id} is disabled`, 422);
    return { ran: true };
  }
}
