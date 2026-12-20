// The tabs and windows of one fake engine session (agent-control spec 2.13).
// Each tab owns its page, console buffer, traffic, network capture, response
// waits, load state, dialogs, armed file slot and session history. Cookies
// stay profile-wide.
// A tab-scoped call with no tab drives the active tab of the last active window.
// The order of the tabs list is the tab strip order of each window, with every
// pinned tab before every unpinned one (tab pin spec D3).
// An extension surface is listed and driven only while extension automation is
// on, and is never the default tab (extension-automation spec 2.3).

import { NEW_WINDOW, type ConsoleMessage, type DeviceConfig, type FrameId, type HistoryAction, type TabId, type TabInfo, type TabKind } from "@antidetect/contracts";
import type { CookieJar } from "./cookieJar.ts";
import { DialogLog } from "./dialogLog.ts";
import { TabDownloads } from "./downloads.ts";
import { EngineRpcError } from "./errors.ts";
import { FileChooserSlot } from "./fileChooser.ts";
import { LoadTracker } from "./loadTracker.ts";
import { NetworkCapture } from "./networkCapture.ts";
import { FRAMELESS_SOURCES, MAIN_FRAME_ID, PageLoader, originOf } from "./pageLoader.ts";
import type { PageModel } from "./pageModel.ts";
import { PageTraffic, type RouteQuery } from "./pageTraffic.ts";
import type { ProxyRoutes, TakenRoute } from "./proxyRoutes.ts";
import { ResponseWaits } from "./responseWaits.ts";

export interface FakeTab {
  readonly id: TabId;
  // A move to another window changes it (tab pin spec D5).
  windowId: string;
  pinned: boolean;
  // The proxy rule of the tab. It stays through a navigation and a move.
  proxyRule: string | null;
  // The launch tab keeps the plain refs e1, e2 and so on. A tab from newTab
  // prefixes them with its id, so a ref of one tab never resolves on another.
  readonly refPrefix: string;
  page: PageModel;
  readonly consoleLog: ConsoleMessage[];
  readonly fileSlot: FileChooserSlot;
  readonly traffic: PageTraffic;
  readonly capture: NetworkCapture;
  readonly waits: ResponseWaits;
  readonly downloads: TabDownloads;
  readonly tracker: LoadTracker;
  readonly dialogs: DialogLog;
  readonly loader: PageLoader;
  readonly history: TabHistory;
  // A toolbar popup or a side panel, which has no slot in the tab strip.
  readonly surface?: { kind: SurfaceKind; extensionId: string };
}

export type SurfaceKind = "extension_popup" | "side_panel";

// The session history of one tab (window-synchronizer spec 2.6). The blank
// page a tab opens with holds no entry, as the initial entry of a new tab.
export class TabHistory {
  private entries: string[] = [];
  private index = -1;

  // A new committed navigation drops the forward entries.
  push(url: string): void {
    this.entries = [...this.entries.slice(0, this.index + 1), url];
    this.index = this.entries.length - 1;
  }

  // The URL that the action loads. No entry to go to fails with no_history.
  step(action: HistoryAction): string {
    const target = action === "back" ? this.index - 1 : action === "forward" ? this.index + 1 : this.index;
    const url = target >= 0 ? this.entries[target] : undefined;
    if (url === undefined) throw new EngineRpcError("no_history", `no history entry to go ${action} to`);
    this.index = target;
    return url;
  }
}

export interface TabSetDeps {
  cookieJar: CookieJar;
  now: () => number;
  random?: () => number;
  device: () => DeviceConfig;
  proxyRoutes: ProxyRoutes;
}

// Stops the timers of the tab and fails each wait that still runs.
function disposeTab(tab: FakeTab): void {
  tab.fileSlot.clear();
  tab.traffic.reset();
  tab.capture.reset();
  tab.waits.clear();
  tab.downloads.reset();
  tab.tracker.reset();
  tab.dialogs.reset();
}

export interface MoveTarget {
  index?: number;
  window?: string;
}

export class TabSet {
  // Tabs in tab strip order. A new tab joins at the end.
  private tabs: FakeTab[] = [];
  private readonly activeByWindow = new Map<string, TabId>();
  // The last entry is the last active window.
  private windowOrder: string[] = [];
  // The windows whose input lane plays a gesture (spec 2.13).
  private readonly busyLanes = new Set<string>();
  // Ids count up for the life of the engine process, so an id is never reused.
  private tabCount = 0;
  private windowCount = 0;
  private frameCount = 1;
  // popup-<n> and panel-<n> share one counter.
  private surfaceCount = 0;
  // The TYPE_APP_POPUP windows that an extension opened.
  private readonly appWindows = new Set<string>();
  // The extension automation switch. The engine sets it.
  extensionsDriven = false;

  constructor(private readonly deps: TabSetDeps) {}

  // A new session: every tab closes and one blank tab opens in a new window.
  reset(): FakeTab {
    this.clear();
    return this.open(true, "");
  }

  clear(): void {
    for (const tab of this.tabs) disposeTab(tab);
    this.tabs = [];
    this.activeByWindow.clear();
    this.windowOrder = [];
    this.busyLanes.clear();
    this.appWindows.clear();
  }

  // inWindow true opens a new window that becomes the last active window, with
  // the tab active. False adds a tab to the last active normal window: in the
  // background, or as its active tab when foreground is true.
  open(inWindow: boolean, refPrefix?: string, foreground = false): FakeTab {
    const id = this.nextTabId();
    const lastWindow = this.lastNormalWindow();
    const windowId = inWindow || lastWindow === undefined ? this.openWindow() : lastWindow;
    const prefix = refPrefix ?? `${id}:`;
    const tab = this.buildTab(id, windowId, prefix);
    this.tabs.push(tab);
    if (foreground || !this.activeByWindow.has(windowId)) this.activeByWindow.set(windowId, id);
    return tab;
  }

  // A target=_blank link: a new active tab in the opener's window, which
  // becomes the last active window, so the popup is the default tab. A
  // Control+click opens it in the background and the opener stays active. It
  // takes the proxy rule of the opener (tab-and-domain-proxy spec D8).
  openPopup(opener: FakeTab, foreground = true): FakeTab {
    const id = this.nextTabId();
    const tab = this.buildTab(id, opener.windowId, `${id}:`);
    tab.proxyRule = opener.proxyRule;
    this.tabs.push(tab);
    if (foreground) this.activeByWindow.set(opener.windowId, tab.id);
    this.windowOrder = [...this.windowOrder.filter((id) => id !== opener.windowId), opener.windowId];
    return tab;
  }

  private nextTabId(): TabId {
    this.tabCount += 1;
    return `tab-${this.tabCount}`;
  }

  // A TYPE_APP_POPUP window that an extension opens, as chrome.windows.create
  // does. It becomes the last active window. The caller loads the URL.
  openExtensionWindow(url: string): FakeTab {
    if (!isExtensionUrl(url)) throw new Error(`${url} is not a ${EXTENSION_SCHEME} URL`);
    const tab = this.open(true);
    this.appWindows.add(tab.windowId);
    return tab;
  }

  // The toolbar popup or the side panel of a window. A window shows one of
  // each, so a new one closes the one before. The caller loads the URL.
  openSurface(kind: SurfaceKind, extensionId: string, windowId: string): FakeTab {
    const shown = this.surfaceOf(windowId, kind);
    if (shown) this.remove(shown);
    this.surfaceCount += 1;
    const id = `${kind === "extension_popup" ? "popup" : "panel"}-${this.surfaceCount}`;
    const tab = { ...this.buildTab(id, windowId, `${id}:`), surface: { kind, extensionId } };
    this.tabs.push(tab);
    return tab;
  }

  surfaceOf(windowId: string, kind: SurfaceKind): FakeTab | undefined {
    return this.tabs.find((tab) => tab.windowId === windowId && tab.surface?.kind === kind);
  }

  // The last web tab fails with last_tab: closing it would end the session.
  // An extension surface never counts as that tab, and an extension window
  // closes whole.
  close(id: TabId): void {
    const tab = this.resolve(id);
    if (this.appWindows.has(tab.windowId) && !tab.surface) {
      for (const member of this.tabs.filter((candidate) => candidate.windowId === tab.windowId && !candidate.surface)) this.remove(member);
      return;
    }
    const webTabs = this.tabs.filter((candidate) => this.kindOf(candidate) === "tab");
    if (this.kindOf(tab) === "tab" && webTabs.length === 1) throw new EngineRpcError("last_tab", `${id} is the only open tab`);
    this.remove(tab);
  }

  // Closes every surface and extension tab of the extension, as an unload does.
  closeExtension(extensionId: string): void {
    for (const tab of this.tabs.filter((candidate) => this.extensionIdOf(candidate) === extensionId)) this.remove(tab);
  }

  // The named tab, or with no id the active tab of the last active window. An
  // extension surface fails with extension_automation_off while the switch is off.
  resolve(id?: TabId): FakeTab {
    const wanted = id ?? this.defaultTabId();
    const tab = this.tabs.find((candidate) => candidate.id === wanted);
    if (!tab) throw new EngineRpcError("no_such_tab", `no open tab ${wanted}`);
    if (!this.extensionsDriven && this.kindOf(tab) !== "tab") {
      throw new EngineRpcError("extension_automation_off", `${wanted} is an extension surface and extension automation is off`);
    }
    return tab;
  }

  // Makes the tab the active tab of its window, as a click on the tab strip. A
  // popup or a panel shows beside the strip and changes no active tab.
  activate(tab: FakeTab): void {
    if (!tab.surface) this.activeByWindow.set(tab.windowId, tab.id);
  }

  isActive(tab: FakeTab): boolean {
    return tab.surface !== undefined || this.activeByWindow.get(tab.windowId) === tab.id;
  }

  // The named window that shows a toolbar, else the last active one. An
  // extension window has no toolbar.
  toolbarWindow(windowId?: string): string {
    const id = windowId ?? this.lastNormalWindow();
    if (id === undefined || !this.activeByWindow.has(id) || this.appWindows.has(id)) {
      throw new EngineRpcError("no_toolbar_window", `no open window with a toolbar${windowId === undefined ? "" : ` named ${windowId}`}`);
    }
    return id;
  }

  // The active tab of the window, the tab a toolbar click acts on.
  activeTabOf(windowId: string): FakeTab {
    const tab = this.tabs.find((candidate) => candidate.id === this.activeByWindow.get(windowId));
    if (!tab) throw new EngineRpcError("no_toolbar_window", `${windowId} has no active tab`);
    return tab;
  }

  kindOf(tab: FakeTab): TabKind {
    if (tab.surface) return tab.surface.kind;
    if (!isExtensionUrl(tab.page.url)) return "tab";
    return this.appWindows.has(tab.windowId) ? "extension_window" : "extension_page";
  }

  extensionIdOf(tab: FakeTab): string | undefined {
    if (tab.surface) return tab.surface.extensionId;
    return isExtensionUrl(tab.page.url) ? new URL(tab.page.url).host : undefined;
  }

  // The tabs of one window share one input lane: input fails while the lane
  // of the tab's window plays a gesture, and the playing tab stays active.
  requireLane(tab: FakeTab): void {
    if (this.busyLanes.has(tab.windowId)) {
      throw new EngineRpcError("gesture_in_progress", `a gesture still plays in ${tab.windowId}`);
    }
  }

  // Activates the tab, holds its window's lane for ms, then runs play. A tab
  // that stopped being the active tab of its window meanwhile fails with
  // tab_hidden, and play does not run: no hidden page gets input.
  playInLane<T>(tab: FakeTab, ms: number, play: () => T): Promise<T> {
    this.requireLane(tab);
    this.activate(tab);
    this.busyLanes.add(tab.windowId);
    return new Promise<T>((resolve, reject) => {
      setTimeout(() => {
        this.busyLanes.delete(tab.windowId);
        if (!this.isActive(tab)) {
          reject(new EngineRpcError("tab_hidden", `${tab.id} stopped being the active tab of its window`));
          return;
        }
        try {
          resolve(play());
        } catch (error) {
          reject(error);
        }
      }, ms);
    });
  }

  hasWindow(windowId: string): boolean {
    return this.activeByWindow.has(windowId);
  }

  // An extension window is not a normal window.
  isNormalWindow(windowId: string): boolean {
    return this.activeByWindow.has(windowId) && !this.appWindows.has(windowId);
  }

  normalWindowCount(): number {
    return this.windowOrder.filter((windowId) => this.isNormalWindow(windowId)).length;
  }

  stripSize(windowId: string): number {
    return this.stripOf(windowId).length;
  }

  // Closes the window with every tab, its popup and its panel, as its close
  // button does. The answer names each closed tab.
  closeWindow(windowId: string): TabId[] {
    const members = this.tabs.filter((tab) => tab.windowId === windowId);
    for (const tab of members.filter((member) => !member.surface)) this.remove(tab);
    return members.map((tab) => tab.id);
  }

  // A close by the person has no last_tab refusal: the engine keeps the last
  // window before the close comes here.
  closeByPerson(id: TabId): void {
    this.remove(this.normalTab(id));
  }

  defaultWindowId(): string {
    return this.resolve().windowId;
  }

  // Exactly one listed tab has default true: the tab a call with no tab drives.
  // With the switch off the fake lists in opening order. With it on, the order
  // of spec 2.3: the last active window first, then per window its strip tabs,
  // its popup and its panel.
  list(): TabInfo[] {
    const defaultId = this.defaultTabId();
    return this.visibleTabs().map((tab) => {
      const extensionId = this.extensionIdOf(tab);
      return {
        id: tab.id,
        url: tab.page.url,
        title: tab.page.title,
        windowId: tab.windowId,
        active: this.isActive(tab),
        default: tab.id === defaultId,
        kind: this.kindOf(tab),
        ...(extensionId === undefined ? {} : { extensionId }),
        pinned: tab.pinned,
        ...(tab.surface ? {} : { index: this.stripOf(tab.windowId).indexOf(tab) }),
        ...(tab.proxyRule === null ? {} : { proxyRule: tab.proxyRule }),
      };
    });
  }

  // Pinning puts the tab at the end of the pinned tabs, unpinning at the first
  // place after them. A tab already in that state stays (tab pin spec 2.3).
  setPinned(id: TabId, pinned: boolean): FakeTab {
    const tab = this.normalTab(id);
    if (tab.pinned === pinned) return tab;
    tab.pinned = pinned;
    this.place(tab, tab.windowId, pinned ? Infinity : 0);
    return tab;
  }

  // Moves the tab in its window, into another normal window in the background,
  // or alone into a new window as its active tab (tab pin spec 2.4). A window
  // with no strip tab left closes. leavesWindow runs before a move to another
  // window changes anything, so the caller can refuse it.
  move(id: TabId, target: MoveTarget, leavesWindow: (tab: FakeTab) => void): FakeTab {
    const tab = this.normalTab(id);
    const window = target.window ?? tab.windowId;
    if (window === tab.windowId) {
      this.place(tab, tab.windowId, target.index ?? Infinity);
      return tab;
    }
    const toNew = window === NEW_WINDOW;
    if (toNew && this.stripOf(tab.windowId).length === 1) return tab;
    if (!toNew) this.requireNormalWindow(window);
    leavesWindow(tab);
    this.leave(tab);
    const windowId = toNew ? this.openWindow() : window;
    this.place(tab, windowId, toNew ? 0 : (target.index ?? Infinity));
    if (toNew) this.activeByWindow.set(windowId, tab.id);
    return tab;
  }

  // A toolbar popup, a side panel and a tab of an extension window sit in no
  // normal tab strip.
  normalTab(id: TabId): FakeTab {
    const tab = this.resolve(id);
    if (tab.surface || this.appWindows.has(tab.windowId)) {
      throw new EngineRpcError("not_normal_window", `${tab.id} is not a tab of a normal browser window`);
    }
    return tab;
  }

  proxyRules(): Record<TabId, string | null> {
    return Object.fromEntries(this.tabs.map((tab) => [tab.id, tab.proxyRule]));
  }

  // Ends the open requests that the new route table sends elsewhere.
  abortRerouted(): void {
    for (const tab of this.tabs) tab.traffic.abortRerouted();
  }

  // A worker belongs to every tab of its origin, so it takes their rule only
  // when they all share it (engine-ipc.md "Proxy routes").
  private routeFor(tab: FakeTab, query: RouteQuery): TakenRoute {
    const ownedByTab = !FRAMELESS_SOURCES.includes(query.source);
    const origin = originOf(query.initiatorUrl ?? "");
    const shared = ownedByTab || this.tabs.every((other) => originOf(other.page.url) !== origin || other.proxyRule === tab.proxyRule || other === tab);
    return this.deps.proxyRoutes.take(query.url, shared ? tab.proxyRule : null);
  }

  private requireNormalWindow(windowId: string): void {
    if (!this.activeByWindow.has(windowId)) throw new EngineRpcError("no_such_window", `no open window ${windowId}`);
    if (this.appWindows.has(windowId)) throw new EngineRpcError("not_normal_window", `${windowId} is not a normal browser window`);
  }

  // Takes the tab out of its window. The next tab becomes active there, and a
  // window with no strip tab left closes, as after a drag in Chrome.
  private leave(tab: FakeTab): void {
    const at = this.tabs.indexOf(tab);
    this.tabs.splice(at, 1);
    if (this.activeByWindow.get(tab.windowId) === tab.id) this.activateNeighbour(tab.windowId, at);
  }

  // Puts the tab in the strip of the window at index, clamped to the zone of
  // its pinned state: pinned tabs first, then unpinned ones.
  private place(tab: FakeTab, windowId: string, index: number): void {
    const at = this.tabs.indexOf(tab);
    if (at !== -1) this.tabs.splice(at, 1);
    tab.windowId = windowId;
    const strip = this.stripOf(windowId);
    const pinnedCount = strip.filter((candidate) => candidate.pinned).length;
    const [low, high] = tab.pinned ? [0, pinnedCount] : [pinnedCount, strip.length];
    const slot = Math.min(Math.max(index, low), high);
    const before = strip[slot];
    const last = strip[strip.length - 1];
    const insertAt = before ? this.tabs.indexOf(before) : last ? this.tabs.indexOf(last) + 1 : this.tabs.length;
    this.tabs.splice(insertAt, 0, tab);
  }

  private stripOf(windowId: string): FakeTab[] {
    return this.tabs.filter((tab) => tab.windowId === windowId && !tab.surface);
  }

  // The launch tab's main frame is f1; every other frame id comes from one
  // counter for the life of the engine process.
  private buildTab(id: TabId, windowId: string, refPrefix: string): FakeTab {
    const { cookieJar, now, random, device, proxyRoutes } = this.deps;
    const traffic = new PageTraffic(cookieJar, now, (query) => this.routeFor(tab, query));
    const capture = new NetworkCapture();
    const waits = new ResponseWaits();
    const downloads = new TabDownloads(now);
    const tracker = new LoadTracker(now);
    for (const observer of [capture, waits, tracker]) traffic.observe(observer);
    traffic.observe({
      started: ({ url, resourceType, route }) => proxyRoutes.log({ tab: id, url, resourceType, ...route }),
      finished: () => undefined,
    });
    const nextFrameId = (): FrameId => `f${++this.frameCount}`;
    const mainFrameId = refPrefix === "" ? MAIN_FRAME_ID : nextFrameId();
    const loader = new PageLoader(traffic, tracker, device, { mainFrameId, nextFrameId, refPrefix });
    const tab: FakeTab = {
      id,
      windowId,
      refPrefix,
      page: loader.blankPage(),
      consoleLog: [],
      fileSlot: new FileChooserSlot(),
      traffic,
      capture,
      waits,
      downloads,
      tracker,
      dialogs: new DialogLog(now, random),
      loader,
      history: new TabHistory(),
      pinned: false,
      proxyRule: null,
    };
    return tab;
  }

  private openWindow(): string {
    this.windowCount += 1;
    const windowId = `window-${this.windowCount}`;
    this.windowOrder.push(windowId);
    return windowId;
  }

  private remove(tab: FakeTab): void {
    const index = this.tabs.indexOf(tab);
    this.tabs.splice(index, 1);
    disposeTab(tab);
    if (this.activeByWindow.get(tab.windowId) === tab.id) this.activateNeighbour(tab.windowId, index);
  }

  // The strip tab that took the closed tab's place in the window becomes
  // active, or the one before it. A window with no tab left closes with its
  // popup and panel.
  private activateNeighbour(windowId: string, closedIndex: number): void {
    const inStrip = (tab: FakeTab): boolean => tab.windowId === windowId && !tab.surface;
    const after = this.tabs.slice(closedIndex).find(inStrip);
    const before = this.tabs.slice(0, closedIndex).reverse().find(inStrip);
    const next = after ?? before;
    if (next) {
      this.activeByWindow.set(windowId, next.id);
      return;
    }
    this.activeByWindow.delete(windowId);
    this.appWindows.delete(windowId);
    this.windowOrder = this.windowOrder.filter((candidate) => candidate !== windowId);
    for (const surface of this.tabs.filter((tab) => tab.windowId === windowId)) this.remove(surface);
  }

  private lastNormalWindow(): string | undefined {
    return [...this.windowOrder].reverse().find((windowId) => !this.appWindows.has(windowId));
  }

  private visibleTabs(): FakeTab[] {
    if (!this.extensionsDriven) return this.tabs.filter((tab) => this.kindOf(tab) === "tab");
    const rank = (tab: FakeTab): number => SURFACE_RANK.indexOf(tab.surface?.kind);
    return [...this.windowOrder]
      .reverse()
      .flatMap((windowId) => this.tabs.filter((tab) => tab.windowId === windowId).sort((a, b) => rank(a) - rank(b)));
  }

  // The active tab of the last active window whose active tab is a web tab.
  private defaultTabId(): TabId {
    for (const windowId of [...this.windowOrder].reverse()) {
      const tab = this.tabs.find((candidate) => candidate.id === this.activeByWindow.get(windowId));
      if (tab !== undefined && this.kindOf(tab) === "tab") return tab.id;
    }
    throw new EngineRpcError("not_launched", "launch first");
  }
}

const EXTENSION_SCHEME = "chrome-extension://";

// The listing order inside one window: strip tabs, then the popup, then the panel.
const SURFACE_RANK: readonly (SurfaceKind | undefined)[] = [undefined, "extension_popup", "side_panel"];

function isExtensionUrl(url: string): boolean {
  return url.startsWith(EXTENSION_SCHEME);
}
