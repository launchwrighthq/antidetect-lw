// The tabs and windows of FakeSession, kept as the fake engine keeps them (tabs spec 2.4). Each tab
// has its own scripted page: state, elements, network and answers. Cookies stay on the session.
// The default tab is the active tab of the last active window: newTab with window true and a popup
// move it, a background tab does not. FakeSession pins its first tab, so the default does not move
// its calls. Input does not activate a background tab here.
//
// An extension surface is a page too (extension-automation spec 2.3). An extension page or window
// is a tab of a window, a popup or a side panel shows beside the tabs of its window. No surface is
// the default, and no surface counts as the last tab.
//
// The order of the pages is the order of each tab strip, and every pinned tab of a window comes
// before its unpinned tabs (tab pin spec 2.3, 2.4). An extension window is not a normal window.

import { AntidetectError, ButtonHeld, KeyHeld, NoSuchTab, NoToolbarWindow } from "./errors.ts";
import { AnswerBook, type Handler } from "./fake_answers.ts";
import { FakeCaptchas } from "./fake_captchas.ts";
import { FakeDownloads } from "./fake_downloads.ts";
import { FakeLocators } from "./fake_locators.ts";
import { FakeNetwork } from "./fake_network.ts";
import { FakePageState } from "./fake_page.ts";
import type { FakeProxyRule } from "./fake_proxy_rules.ts";
import type { TabInfo, TabKind } from "./types/results.ts";

// The kinds that sit in the tab strip of a window. A popup and a side panel do not.
const STRIP_KINDS: readonly TabKind[] = ["tab", "extension_page", "extension_window"];
// The kinds that pin, unpin, move and a tab proxy take: the tabs of a normal window.
const NORMAL_KINDS: readonly TabKind[] = ["tab", "extension_page"];
const ID_PREFIXES: Partial<Record<TabKind, string>> = { extension_popup: "popup", side_panel: "panel" };
const NEW_WINDOW = "new";

export class FakeTabPage {
  readonly tabId: string;
  windowId: string;
  readonly kind: TabKind;
  readonly extensionId: string | null;
  pinned = false;
  /** The rule of fake_proxy_rules, shared with the popups that the page opens. */
  proxyRule: FakeProxyRule | null = null;
  readonly state = new FakePageState();
  readonly locators = new FakeLocators();
  readonly network = new FakeNetwork();
  readonly downloads = new FakeDownloads();
  readonly captchas = new FakeCaptchas();
  readonly handlers: ReadonlyMap<string, Handler>;
  readonly answers = new AnswerBook();
  text: string | null = null;
  inputs: Map<string, string | null> | null = null;

  constructor(tabId: string, windowId: string, kind: TabKind = "tab", extensionId: string | null = null) {
    this.tabId = tabId;
    this.windowId = windowId;
    this.kind = kind;
    this.extensionId = extensionId;
    this.handlers = new Map(Object.entries({ ...this.state.tools(), ...this.locators.tools(), ...this.network.tools(), ...this.downloads.tools(), ...this.captchas.tools() }));
  }
}

/** Starts with one tab in one window. Ids count up and are never reused. */
export class FakeTabSet {
  #pages: FakeTabPage[] = [];
  readonly #active = new Map<string, string>();
  // The last entry is the last active window.
  #windows: string[] = [];
  readonly #counts = new Map<string, number>();
  #windowCount = 0;

  constructor() {
    this.open(true);
  }

  /** A tab in a new window that becomes the last active one, or a background tab. */
  open(inWindow: boolean, kind: TabKind = "tab", extensionId: string | null = null): FakeTabPage {
    if (inWindow || this.#windows.length === 0) {
      this.#windowCount += 1;
      this.#windows.push(`window-${this.#windowCount}`);
    }
    const page = this.#add(this.#windows.at(-1)!, kind, extensionId);
    if (!this.#active.has(page.windowId)) this.#active.set(page.windowId, page.tabId);
    return page;
  }

  /** A popup or a side panel in windowId, else in the last active window. A window shows one of each, so a second one replaces the first. */
  openBeside(kind: TabKind, extensionId: string, windowId: string | undefined): FakeTabPage {
    const window = windowId ?? this.#windows.at(-1)!;
    if (!this.#windows.includes(window)) throw new NoToolbarWindow("no_toolbar_window", `no window ${window}`, 422);
    this.#pages = this.#pages.filter((page) => page.windowId !== window || page.kind !== kind);
    return this.#add(window, kind, extensionId);
  }

  /** Close every surface of the extension, as an unload does. */
  closeExtension(extensionId: string): void {
    for (const page of this.#pages.filter((open) => open.extensionId === extensionId)) {
      if (this.#pages.includes(page)) this.close(page.tabId);
    }
  }

  /** A new active tab in the opener's window, which becomes the last active window. */
  openPopup(opener: FakeTabPage): FakeTabPage {
    const page = this.#add(opener.windowId, "tab", null);
    page.proxyRule = opener.proxyRule;
    this.#active.set(opener.windowId, page.tabId);
    this.#windows = [...this.#windows.filter((window) => window !== opener.windowId), opener.windowId];
    return page;
  }

  close(tabId: string): void {
    const page = this.page(tabId);
    if (page.kind === "tab" && this.#pages.filter((open) => open.kind === "tab").length === 1) {
      throw new AntidetectError("last_tab", `${tabId} is the only open tab`, 422);
    }
    this.#leave(page);
  }

  /** Pin to the end of the pinned tabs, unpin to the first place after them. A tab already in that state stays where it is. */
  setPinned(tabId: string, pinned: boolean): void {
    const page = this.normalPage(tabId);
    if (page.pinned === pinned) return;
    page.pinned = pinned;
    this.#place(page, this.#strip(page.windowId).filter((open) => open !== page && open.pinned).length);
  }

  /** Move the tab in its window, into another normal window in the background, or alone into a new window. The index clamps to the end and to the zone of the pinned state. */
  move(tabId: string, index: unknown, window: unknown): void {
    if (index === undefined && window === undefined) throw new AntidetectError("invalid_argument", "move_tab needs index or window", 400);
    if (index !== undefined && (!Number.isInteger(index) || (index as number) < 0)) {
      throw new AntidetectError("invalid_argument", `index ${JSON.stringify(index)} is not 0 or more`, 400);
    }
    const page = this.normalPage(tabId);
    if (window === NEW_WINDOW) {
      this.#moveToNewWindow(page);
      return;
    }
    const target = window === undefined ? page.windowId : String(window);
    if (target !== page.windowId) {
      this.#checkTarget(target);
      this.#checkNotHeld(page);
    }
    const place = this.#clamp(page, target, index as number | undefined);
    if (target !== page.windowId) {
      this.#leave(page);
      page.windowId = target;
    }
    this.#place(page, place);
  }

  /** Set or clear the rule of a tab and reload it. A tab that stays with no rule does not reload. */
  setProxyRule(tabId: string, rule: FakeProxyRule | null): void {
    const page = this.normalPage(tabId);
    if (page.proxyRule === null && rule === null) return;
    page.proxyRule = rule;
    page.handlers.get("reload")!({});
  }

  /** The id and the rule of each tab that has one. */
  proxyRules(): [tabId: string, rule: FakeProxyRule][] {
    return this.#pages.flatMap((page) => (page.proxyRule === null ? [] : [[page.tabId, page.proxyRule] as [string, FakeProxyRule]]));
  }

  page(tabId: string): FakeTabPage {
    const found = this.#pages.find((page) => page.tabId === tabId);
    if (found === undefined) throw new NoSuchTab("no_such_tab", `no open tab ${tabId}`, 422);
    return found;
  }

  /** The active tab of the last active window whose active tab shows no extension page. */
  default(): FakeTabPage | undefined {
    for (const window of [...this.#windows].reverse()) {
      const page = this.page(this.#active.get(window)!);
      if (page.kind === "tab") return page;
    }
    return undefined;
  }

  info(tabId: string): TabInfo {
    const page = this.page(tabId);
    const info: TabInfo = {
      id: page.tabId,
      url: page.state.url,
      title: page.state.title ?? "",
      windowId: page.windowId,
      active: page.kind in ID_PREFIXES || this.#active.get(page.windowId) === page.tabId,
      default: page === this.default(),
      kind: page.kind,
      pinned: page.pinned,
    };
    if (STRIP_KINDS.includes(page.kind)) info.index = this.#strip(page.windowId).indexOf(page);
    if (page.extensionId !== null) info.extensionId = page.extensionId;
    if (page.proxyRule !== null) {
      info.proxyRule = page.proxyRule.id;
      info.proxy = page.proxyRule.proxy.label;
    }
    return info;
  }

  infos(): TabInfo[] {
    return this.#pages.map((page) => this.info(page.tabId));
  }

  #add(windowId: string, kind: TabKind, extensionId: string | null): FakeTabPage {
    const prefix = ID_PREFIXES[kind] ?? "tab";
    const count = (this.#counts.get(prefix) ?? 0) + 1;
    this.#counts.set(prefix, count);
    const page = new FakeTabPage(`${prefix}-${count}`, windowId, kind, extensionId);
    this.#pages.push(page);
    return page;
  }

  #strip(windowId: string): FakeTabPage[] {
    return this.#pages.filter((page) => page.windowId === windowId && STRIP_KINDS.includes(page.kind));
  }

  normalPage(tabId: string): FakeTabPage {
    const page = this.page(tabId);
    if (!NORMAL_KINDS.includes(page.kind)) throw new AntidetectError("not_normal_window", `${tabId} is a ${page.kind}, not a tab of a normal window`, 422);
    return page;
  }

  #checkTarget(windowId: string): void {
    if (!this.#windows.includes(windowId)) throw new AntidetectError("no_such_window", `no open window ${windowId}`, 422);
    if (this.#strip(windowId).some((page) => !NORMAL_KINDS.includes(page.kind))) {
      throw new AntidetectError("not_normal_window", `${windowId} is an extension window`, 422);
    }
  }

  #checkNotHeld(page: FakeTabPage): void {
    const { buttons, keys } = page.state.held;
    const [button] = [...buttons].sort();
    if (button !== undefined) throw new ButtonHeld("button_held", `${page.tabId} holds the ${button} button`, 422);
    const [key] = [...keys].sort();
    if (key !== undefined) throw new KeyHeld("key_held", `${page.tabId} holds the key ${JSON.stringify(key)}`, 422);
  }

  /** index, kept in the zone of the pinned state in the strip of windowId without page. undefined is the end of the zone. */
  #clamp(page: FakeTabPage, windowId: string, index: number | undefined): number {
    const others = this.#strip(windowId).filter((open) => open !== page);
    const pinned = others.filter((open) => open.pinned).length;
    const [low, high] = page.pinned ? [0, pinned] : [pinned, others.length];
    return index === undefined ? high : Math.min(Math.max(index, low), high);
  }

  /** Put page at index of the strip of its window. */
  #place(page: FakeTabPage, index: number): void {
    if (this.#pages.includes(page)) this.#pages.splice(this.#pages.indexOf(page), 1);
    const strip = this.#strip(page.windowId);
    const last = strip.at(-1);
    let at = this.#pages.length;
    if (index < strip.length) at = this.#pages.indexOf(strip[index]!);
    else if (last !== undefined) at = this.#pages.indexOf(last) + 1;
    this.#pages.splice(at, 0, page);
  }

  /** The only tab of its window stays. Else the tab becomes the only, active tab of a new window, which becomes the last active one, as a newTab window does. */
  #moveToNewWindow(page: FakeTabPage): void {
    if (this.#strip(page.windowId).length === 1) return;
    this.#checkNotHeld(page);
    this.#leave(page);
    this.#windowCount += 1;
    page.windowId = `window-${this.#windowCount}`;
    this.#windows.push(page.windowId);
    this.#active.set(page.windowId, page.tabId);
    this.#pages.push(page);
  }

  /** Take page out of its window. When it was the active tab, a neighbour takes over. */
  #leave(page: FakeTabPage): void {
    const index = this.#pages.indexOf(page);
    this.#pages.splice(index, 1);
    if (this.#active.get(page.windowId) === page.tabId) this.#activateNeighbour(page.windowId, index);
  }

  /** The tab that took the closed tab's place becomes active, or the one before it. A window with no tab left closes. */
  #activateNeighbour(windowId: string, closedIndex: number): void {
    const inStrip = (page: FakeTabPage): boolean => page.windowId === windowId && STRIP_KINDS.includes(page.kind);
    const after = this.#pages.slice(closedIndex).find(inStrip);
    const before = this.#pages.slice(0, closedIndex).filter(inStrip).at(-1);
    const following = after ?? before;
    if (following !== undefined) {
      this.#active.set(windowId, following.tabId);
      return;
    }
    this.#active.delete(windowId);
    this.#windows = this.#windows.filter((window) => window !== windowId);
    this.#pages = this.#pages.filter((page) => page.windowId !== windowId);
  }
}
