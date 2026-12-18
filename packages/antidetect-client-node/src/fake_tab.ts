// FakeTab: a tab of a FakeSession, scripted on its own page (tabs spec 2.4). Each call records its
// tab, in the calls list of the session.

import type { ToolArgs } from "./driver.ts";
import type { FakeCall } from "./fake_answers.ts";
import type { FakeSessionSide } from "./fake_page_api.ts";
import { FakeScriptedPage } from "./fake_scripted_page.ts";
import type { FakeSession } from "./fake_session.ts";
import type { FakeTabPage } from "./fake_tabs.ts";
import { proxyArgument, type ProxyInput } from "./proxy.ts";
import { moveArgs, type TabMoveOptions } from "./tab.ts";
import type { SetDomainProxyResult, TabInfo, TabKind } from "./types/results.ts";
import type { TabLister } from "./waits.ts";

export class FakeTab extends FakeScriptedPage {
  readonly id: string;
  readonly windowId: string;
  readonly active: boolean;
  readonly default: boolean;
  readonly kind: TabKind;
  readonly extensionId: string | null;
  readonly pinned: boolean;
  readonly index: number | null;
  readonly proxy: string | null;
  readonly profileId: string;
  readonly calls: FakeCall[];
  readonly #session: FakeSession;

  constructor(session: FakeSession, info: TabInfo) {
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
    this.calls = session.calls;
    this.#session = session;
  }

  /** Close the tab. The only open tab throws AntidetectError with code last_tab. */
  async close(): Promise<void> {
    await this.#session._tool("close_tab", { tab: this.id });
  }

  /** Pin the tab in the fake tab strip, as the engine does, and return its new state. */
  async pin(): Promise<FakeTab> {
    return this.#changed(await this.#session._tool("pin_tab", { tab: this.id }));
  }

  async unpin(): Promise<FakeTab> {
    return this.#changed(await this.#session._tool("unpin_tab", { tab: this.id }));
  }

  /** Move the tab in the fake windows, as the engine does. Neither index nor window throws TypeError before any call. */
  async move(options: TabMoveOptions): Promise<FakeTab> {
    return this.#changed(await this.#session._tool("move_tab", moveArgs(this.id, options)));
  }

  /**
   * Give the tab a rule of the fake and reload it. Every proxy that parses answers. Script a refusal
   * with answer("set_tab_proxy", new ProxyUnreachable(...)) on the session.
   */
  async setProxy(proxy: ProxyInput): Promise<SetDomainProxyResult & { tab: FakeTab }> {
    const result = await this.#session._tool("set_tab_proxy", { tab: this.id, proxy: proxyArgument(proxy) });
    return { ...(result as SetDomainProxyResult), tab: this.#changed(result) };
  }

  async clearProxy(): Promise<FakeTab> {
    return this.#changed(await this.#session._tool("clear_tab_proxy", { tab: this.id }));
  }

  override toString(): string {
    return `FakeTab(${this.id} window=${this.windowId} active=${this.active})`;
  }

  get _page(): FakeTabPage {
    return this.#session._tabSet.page(this.id);
  }

  _fakeSession(): FakeSessionSide {
    return this.#session;
  }

  _tabHost(): TabLister<FakeTab> {
    return this.#session;
  }

  override _tool(name: string, args: ToolArgs, waitMs?: number): Promise<unknown> {
    return super._tool(name, { ...args, tab: this.id }, waitMs);
  }

  protected override _record(name: string, args: ToolArgs): void {
    super._record(name, { ...args, tab: this.id });
  }

  #changed(result: unknown): FakeTab {
    return new FakeTab(this.#session, (result as { tab: TabInfo }).tab);
  }
}
