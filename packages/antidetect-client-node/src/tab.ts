// Tab: one open tab of a profile, with the page API of Session bound to its id (tabs spec 2.2, D1).
// Every tool call of a Tab, and of its locators, frames, captures, waits, keyboard and mouse,
// carries tab. id, windowId, active, default, kind, extensionId, pinned, index and proxy are the
// values at the time of the tabs(), newTab() or tab() call; url() and title() read the page now.
// pin(), unpin(), move(), setProxy() and clearProxy() give a new Tab with the values after the
// change (tab pin spec D13). With the extension switch on, a Tab can be an extension surface: kind is extension_page, extension_window,
// extension_popup or side_panel, and extensionId names the extension (extension-automation spec 2.3).

import { field, type ToolArgs } from "./driver.ts";
import { PageApi } from "./page_api.ts";
import { proxyArgument, type ProxyInput } from "./proxy.ts";
import { PROXY_SET_WAIT_MS } from "./proxy_rules.ts";
import type { SetDomainProxyResult, TabInfo, TabKind } from "./types/results.ts";
import type { FileInput } from "./uploads.ts";
import type { TabLister } from "./waits.ts";

/** The session side that a Tab runs on. */
export interface TabOwner extends TabLister<Tab> {
  readonly profileId: string;
  _send(name: string, args: ToolArgs, waitMs?: number): Promise<unknown>;
  _uploadPaths(files: readonly FileInput[]): Promise<string[]>;
}

/** Where move puts a tab. window is a windowId of tabs(), or "new" for a new window, which ignores index. */
export interface TabMoveOptions {
  index?: number;
  window?: string;
}

/** The move_tab arguments. Neither index nor window throws TypeError before any call. */
export function moveArgs(tab: string, options: TabMoveOptions): ToolArgs {
  if (options.index === undefined && options.window === undefined) throw new TypeError("move needs index, window or both");
  const args: ToolArgs = { tab };
  if (options.index !== undefined) args.index = options.index;
  if (options.window !== undefined) args.window = options.window;
  return args;
}

/** The answer of setProxy. tab is a new Tab with the state after the change. */
export interface TabProxyResult extends SetDomainProxyResult {
  tab: Tab;
}

export class Tab extends PageApi<Tab> {
  readonly id: string;
  readonly windowId: string;
  readonly active: boolean;
  readonly default: boolean;
  readonly kind: TabKind;
  readonly extensionId: string | null;
  readonly pinned: boolean;
  /** The zero-based place in the tab strip. null on a toolbar popup and a side panel. */
  readonly index: number | null;
  /** The label of the tab proxy, such as "HTTP host:port". null with no tab proxy. */
  readonly proxy: string | null;
  readonly profileId: string;
  readonly #session: TabOwner;

  constructor(session: TabOwner, info: TabInfo) {
    super();
    this.id = info.id;
    this.windowId = info.windowId;
    this.active = Boolean(info.active);
    this.default = Boolean(info.default);
    this.kind = info.kind ?? "tab";
    this.extensionId = info.extensionId ?? null;
    this.pinned = info.pinned ?? false;
    this.index = info.index ?? null;
    this.proxy = info.proxy ?? null;
    this.profileId = session.profileId;
    this.#session = session;
  }

  /** Close the tab, or the popup, panel or window of an extension surface. The only open web tab throws last_tab. */
  async close(): Promise<void> {
    await this.#session._send("close_tab", { tab: this.id });
  }

  /** Pin the tab at the end of the pinned tabs of its window. A pinned tab stays where it is. A tab outside a normal window throws not_normal_window. */
  async pin(): Promise<Tab> {
    return this.#changed("pin_tab", await this.#session._send("pin_tab", { tab: this.id }));
  }

  /** Unpin the tab to the first place after the pinned tabs of its window. An unpinned tab stays where it is. */
  async unpin(): Promise<Tab> {
    return this.#changed("unpin_tab", await this.#session._send("unpin_tab", { tab: this.id }));
  }

  /** Move the tab to index in its window, or into window. The index clamps to the end and to the zone of the pinned state. A tab moved into another window lands there in the background. */
  async move(options: TabMoveOptions): Promise<Tab> {
    const args = moveArgs(this.id, options);
    return this.#changed("move_tab", await this.#session._send("move_tab", args));
  }

  /**
   * Give the tab its own proxy for everything its page loads, and reload the tab. A domain rule
   * still wins over it. The proxy stays through navigation and a browser restart. One that does not
   * answer throws ProxyUnreachable and changes nothing.
   */
  async setProxy(proxy: ProxyInput): Promise<TabProxyResult> {
    const result = await this.#session._send("set_tab_proxy", { tab: this.id, proxy: proxyArgument(proxy) }, PROXY_SET_WAIT_MS);
    return { ...(result as SetDomainProxyResult), tab: this.#changed("set_tab_proxy", result) };
  }

  /** Take the proxy off the tab and reload it. A tab with no proxy stays as it is. */
  async clearProxy(): Promise<Tab> {
    return this.#changed("clear_tab_proxy", await this.#session._send("clear_tab_proxy", { tab: this.id }));
  }

  override toString(): string {
    return `Tab(${this.id} window=${this.windowId} active=${this.active})`;
  }

  _tool(name: string, args: ToolArgs, waitMs?: number): Promise<unknown> {
    return this.#session._send(name, { ...args, tab: this.id }, waitMs);
  }

  _uploadPaths(files: readonly FileInput[]): Promise<string[]> {
    return this.#session._uploadPaths(files);
  }

  _tabHost(): TabLister<Tab> {
    return this.#session;
  }

  #changed(tool: string, result: unknown): Tab {
    return new Tab(this.#session, field<TabInfo>(result, "tab", tool));
  }
}
