// The browsing loop of spec 2.6 (D6, D8): the action mix, the site visits,
// the cookie banner once per site, the stop rules of 2.9 and one event per
// action. It is pure logic over RobotTools, the seeded generator and the clock.

import type { WarmupCookieBanners, WarmupEventKind, WarmupPhrases, WarmupSite, WarmupSiteList, WarmupStopReason } from "@antidetect/contracts";
import type { WarmupClock } from "./clock.ts";
import { answerBanner, phrasesOf } from "./cookieBanner.ts";
import type { PageLink, PageRead } from "./linkRead.ts";
import { clickPoint, isInternalHost, keptLinks, pickLink } from "./linkRules.ts";
import type { SessionLoginWalls } from "./loginWallStore.ts";
import { detectCaptcha, isLoginWall, LeaveSite, NavigationStreak, navigationErrorName, RobotStop, type RobotEnd } from "./pageChecks.ts";
import { dwellMs, followsLink, pagesForSite, pauseBetweenSitesMs, readCurrentPage } from "./reading.ts";
import { toolErrorCode, type RobotTools } from "./robotTools.ts";
import { runSearch } from "./search.ts";
import type { SeededRandom } from "./seededRandom.ts";
import { runVideo } from "./video.ts";

export interface RobotEvent {
  kind: WarmupEventKind;
  url?: string;
  detail?: string;
  screenshot?: Buffer;
}

export interface BrowsingInput {
  tools: RobotTools;
  random: SeededRandom;
  clock: WarmupClock;
  budgetMs: number;
  // Already filtered to the plan's themes.
  lists: WarmupSiteList[];
  // At most GLOBAL_SHARE of the direct visits.
  globalList: WarmupSiteList | null;
  returnUrls: string[];
  options: { search: boolean; video: boolean; cookieBanners: WarmupCookieBanners };
  language: string;
  touch: boolean;
  phrases: WarmupPhrases;
  record(event: RobotEvent): void;
  exitMoved(): Promise<boolean>;
  // The captcha rule asks the solver chain first (captcha-solvers D11): true
  // lets the session go on. Absent, every captcha stops the session.
  solveCaptcha?: () => Promise<boolean>;
  signal: AbortSignal;
}

export interface BrowsingOutcome {
  end: "done" | "stopped" | "failed";
  reason: WarmupStopReason | null;
  spentMs: number;
  pages: number;
  hosts: string[];
  // In list site hosts, for the login wall count across sessions (spec 3.5).
  loginWalls: SessionLoginWalls;
}

export type BrowsingAction = "direct" | "search" | "return" | "video";

export const ACTION_SHARES: Readonly<Record<BrowsingAction, number>> = { direct: 50, search: 25, return: 15, video: 10 };
export const GLOBAL_SHARE = 0.3;
export const NAVIGATION_WAIT_MS = 15_000;

interface LoopEnd {
  end: "done" | RobotEnd;
  reason: WarmupStopReason | null;
  url?: string;
}

function hostOf(url: string): string {
  return new URL(url).hostname;
}

// The event url keeps no query string and no fragment (2.9).
function eventUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

// Refuses every tool call once the signal aborts, so a stopped session drives
// the engine no further.
function abortableTools(tools: RobotTools, signal: AbortSignal): RobotTools {
  return new Proxy(tools, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        signal.throwIfAborted();
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

class BrowsingSession {
  readonly tools: RobotTools;
  readonly random: SeededRandom;
  readonly clock: WarmupClock;
  readonly signal: AbortSignal;
  private readonly startMs: number;
  private readonly denyPhrases: string[];
  private readonly listHosts: string[];
  // hosts holds the hosts the robot reached; tried also holds the failed
  // ones; avoided holds the hosts of a login wall or a failed navigation,
  // which this session does not open again.
  private readonly hosts = new Set<string>();
  private readonly tried = new Set<string>();
  private readonly avoided = new Set<string>();
  private exhausted = false;
  private readonly bannerHosts = new Set<string>();
  private readonly streak = new NavigationStreak();
  private loginWalls = 0;
  private readonly walledSites = new Set<string>();
  private readonly clearSites = new Set<string>();
  private robotTab: string | null = null;
  pages = 0;

  constructor(private readonly input: BrowsingInput) {
    this.tools = abortableTools(input.tools, input.signal);
    this.random = input.random;
    this.clock = input.clock;
    this.signal = input.signal;
    this.startMs = input.clock.now().getTime();
    this.denyPhrases = phrasesOf(input.phrases, input.language, "deny");
    const sites = [...input.lists, ...(input.globalList === null ? [] : [input.globalList])].flatMap((list) => list.sites);
    this.listHosts = [...new Set(sites.map((site) => hostOf(site.url)))];
  }

  spentMs(): number {
    return this.clock.now().getTime() - this.startMs;
  }

  visitedHosts(): string[] {
    return [...this.hosts];
  }

  siteLoginWalls(): SessionLoginWalls {
    return { walled: [...this.walledSites], clear: [...this.clearSites] };
  }

  // The list site host that url belongs to: the same host first, then a
  // subdomain by the internal rule of 2.5. null for a host of no list site.
  private listHostOf(url: string): string | null {
    const host = hostOf(url);
    if (this.listHosts.includes(host)) return host;
    return this.listHosts.find((siteHost) => isInternalHost(host, siteHost)) ?? null;
  }

  private noteSite(into: Set<string>, requestedUrl: string, landed: string): void {
    const site = this.listHostOf(requestedUrl) ?? this.listHostOf(landed);
    if (site !== null) into.add(site);
  }

  private budgetLeft(): boolean {
    return this.spentMs() < this.input.budgetMs;
  }

  record(event: RobotEvent): void {
    const url = eventUrl(event.url);
    this.input.record({ ...event, ...(url === undefined ? {} : { url }) });
  }

  async run(): Promise<LoopEnd> {
    try {
      this.robotTab = (await this.tools.listTabs()).find((tab) => tab.default)?.id ?? null;
      while (this.budgetLeft() && !this.exhausted) {
        if (await this.input.exitMoved()) throw new RobotStop("stopped", "geo_mismatch");
        await this.runAction(this.pickAction());
        if (!this.budgetLeft()) break;
        await this.clock.sleep(pauseBetweenSitesMs(this.random), this.signal);
      }
      return { end: "done", reason: null };
    } catch (error) {
      if (this.signal.aborted) return { end: "stopped", reason: "stopped_by_user" };
      if (error instanceof RobotStop) return { end: error.end, reason: error.reason, ...(error.url === undefined ? {} : { url: error.url }) };
      throw error;
    }
  }

  private searchLists(): WarmupSiteList[] {
    return this.input.lists.filter((list) => list.searchEngine !== null && list.searchTerms.length > 0 && !this.avoided.has(hostOf(list.searchEngine)));
  }

  // Every list of the session, the global list included (2.6.2).
  private videoSites(): WarmupSite[] {
    const lists = this.input.globalList === null ? this.input.lists : [...this.input.lists, this.input.globalList];
    return lists.flatMap((list) => list.sites).filter((site) => site.video === true && !this.avoided.has(hostOf(site.url)));
  }

  private returnCandidates(): string[] {
    return this.input.returnUrls.filter((url) => !this.tried.has(hostOf(url)));
  }

  // A share of an action that is off goes to direct visits.
  private pickAction(): BrowsingAction {
    const on: Record<BrowsingAction, boolean> = {
      direct: true,
      search: this.input.options.search && this.searchLists().length > 0,
      return: this.returnCandidates().length > 0,
      video: this.input.options.video && this.videoSites().length > 0,
    };
    const actions = Object.keys(ACTION_SHARES) as BrowsingAction[];
    const off = actions.filter((action) => !on[action]).reduce((sum, action) => sum + ACTION_SHARES[action], 0);
    return this.random.weightedPick(actions, (action) => (action === "direct" ? ACTION_SHARES.direct + off : on[action] ? ACTION_SHARES[action] : 0));
  }

  private async runAction(action: BrowsingAction): Promise<void> {
    try {
      if (action === "search") await this.search();
      else if (action === "video") await this.video();
      else if (action === "return") await this.visitSite(this.random.pick(this.returnCandidates()));
      else await this.visitDirect();
    } catch (error) {
      if (!(error instanceof LeaveSite)) throw error;
    }
  }

  // A site this session has not opened, from the global list on GLOBAL_SHARE
  // of the picks. When every site is open, a site again that is not avoided.
  private async visitDirect(): Promise<void> {
    const unvisited = (sites: readonly WarmupSite[]) => sites.filter((site) => !this.tried.has(hostOf(site.url)));
    const allowed = (sites: readonly WarmupSite[]) => sites.filter((site) => !this.avoided.has(hostOf(site.url)));
    const listSites = this.input.lists.flatMap((list) => list.sites);
    const globalSites = this.input.globalList?.sites ?? [];
    const preferGlobal = globalSites.length > 0 && this.random.chance(GLOBAL_SHARE);
    const order = preferGlobal ? [globalSites, listSites] : [listSites, globalSites];
    const pool = [...order.map(unvisited), ...order.map(allowed)].find((sites) => sites.length > 0);
    if (pool === undefined) {
      this.exhausted = true;
      return;
    }
    await this.visitSite(this.random.pick(pool).url);
  }

  private async search(): Promise<void> {
    const list = this.random.pick(this.searchLists());
    const outcome = await runSearch(this, {
      searchEngine: list.searchEngine as string,
      term: this.random.pick(list.searchTerms),
      listHosts: this.listHosts,
      denyPhrases: this.denyPhrases,
    });
    if (outcome.kind === "result") await this.visitSite(outcome.url, outcome.url);
    else if (outcome.kind === "no_result" && this.budgetLeft()) await this.visitDirect();
  }

  private async video(): Promise<void> {
    const playPhrases = phrasesOf(this.input.phrases, this.input.language, "play");
    await runVideo(this, { site: this.random.pick(this.videoSites()), playPhrases, denyPhrases: this.denyPhrases });
  }

  // landed is set when the first page of the site is open already.
  private async visitSite(url: string, landed?: string): Promise<void> {
    let page = landed ?? (await this.open(url));
    const siteHost = hostOf(page);
    const pageCount = pagesForSite(this.random);
    for (let index = 1; ; index += 1) {
      await this.read(page);
      if (index >= pageCount || !this.budgetLeft() || !followsLink(this.random)) return;
      const read = await this.tools.readLinks();
      const kept = keptLinks(read.links, { hosts: [siteHost], pageUrl: read.url, viewport: read.viewport, denyPhrases: this.denyPhrases });
      if (kept.length === 0) return;
      page = (await this.clickLink(pickLink(kept, this.random, read.viewport))) ?? (await this.tools.loadState()).url;
    }
  }

  async open(url: string): Promise<string> {
    this.tried.add(hostOf(url));
    let landed: string;
    try {
      landed = (await this.tools.navigate(url)).url;
    } catch (error) {
      this.navigationFailed(url, error);
    }
    this.streak.success();
    this.record({ kind: "navigate", url: landed });
    await this.arrive(url, landed);
    return landed;
  }

  // Throws the stop that the failure reaches, or LeaveSite.
  private navigationFailed(url: string, error: unknown): never {
    const name = navigationErrorName(error);
    if (name === undefined) throw error;
    this.avoided.add(hostOf(url));
    const stop = this.streak.failure(hostOf(url), name);
    if (stop !== null) throw new RobotStop("failed", stop, url);
    throw new LeaveSite(url);
  }

  async clickLink(link: PageLink): Promise<string | null> {
    const before = (await this.tools.loadState()).navigationCount;
    const point = clickPoint(link.box, this.random);
    await this.tools.clickAt(point.x, point.y);
    this.record({ kind: "click", url: link.href });
    return this.awaitNavigation(before, link.href);
  }

  // null when no navigation followed the input within NAVIGATION_WAIT_MS.
  async awaitNavigation(navigationCountBefore: number, requestedUrl: string): Promise<string | null> {
    await this.closeOtherTabs();
    let landed: string;
    try {
      landed = (await this.tools.waitForLoadState("domcontentloaded", navigationCountBefore + 1, NAVIGATION_WAIT_MS)).url;
    } catch (error) {
      if (toolErrorCode(error) === "timeout") return null;
      this.navigationFailed(requestedUrl, error);
    }
    this.streak.success();
    await this.arrive(requestedUrl, landed);
    return landed;
  }

  private async closeOtherTabs(): Promise<void> {
    if (this.robotTab === null) return;
    for (const tab of await this.tools.listTabs()) {
      if (tab.id !== this.robotTab) await this.tools.closeTab(tab.id);
    }
  }

  private async arrive(requestedUrl: string, landed: string): Promise<void> {
    this.hosts.add(hostOf(landed));
    this.tried.add(hostOf(landed));
    let page = await this.tools.readPage();
    if (await detectCaptcha(this.tools, this.clock, this.signal, page)) page = await this.passCaptcha(page.url);
    if (isLoginWall(page.passwordInput, requestedUrl, page.url, this.denyPhrases)) this.loginWall(page.url, requestedUrl);
    this.noteSite(this.clearSites, requestedUrl, page.url);
    await this.answerBanner(page.url);
  }

  // A solved captcha can navigate, so the page is read again.
  private async passCaptcha(url: string): Promise<PageRead> {
    if (this.input.solveCaptcha && (await this.input.solveCaptcha())) return this.tools.readPage();
    throw new RobotStop("stopped", "captcha", url);
  }

  private loginWall(url: string, requestedUrl: string): never {
    this.loginWalls += 1;
    this.avoided.add(hostOf(url));
    this.avoided.add(hostOf(requestedUrl));
    this.noteSite(this.walledSites, requestedUrl, url);
    this.record({ kind: "login_wall", url });
    if (this.loginWalls >= 3) throw new RobotStop("stopped", "login_wall", url);
    throw new LeaveSite(url);
  }

  private async answerBanner(url: string): Promise<void> {
    const host = hostOf(url);
    if (this.bannerHosts.has(host)) return;
    this.bannerHosts.add(host);
    const answer = await answerBanner({
      tools: this.tools,
      random: this.random,
      clock: this.clock,
      signal: this.signal,
      mode: this.input.options.cookieBanners,
      language: this.input.language,
      phrases: this.input.phrases,
    });
    this.record({ kind: "cookie_banner", url, detail: answer });
  }

  async read(url: string): Promise<void> {
    const reading = { tools: this.tools, random: this.random, clock: this.clock, signal: this.signal, touch: this.input.touch };
    const result = await readCurrentPage(reading, dwellMs(this.random));
    this.recordScroll(url, result.steps, result.distance);
  }

  recordScroll(url: string, steps: number, distance: number): void {
    this.pages += 1;
    this.record({ kind: "scroll", url, detail: `${steps} steps, ${distance} px` });
  }

  // The screenshot of a captcha stop, taken before the outcome returns.
  async stopScreenshot(): Promise<Buffer> {
    return this.input.tools.screenshot();
  }
}

function whenAborted(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve(null);
    else signal.addEventListener("abort", () => resolve(null), { once: true });
  });
}

export async function runBrowsingLoop(input: BrowsingInput): Promise<BrowsingOutcome> {
  const session = new BrowsingSession(input);
  const raced = input.signal.aborted ? null : await Promise.race([session.run(), whenAborted(input.signal)]);
  const result: LoopEnd = raced === null || input.signal.aborted ? { end: "stopped", reason: "stopped_by_user" } : raced;
  if (result.reason !== null) {
    const screenshot = result.reason === "captcha" ? await session.stopScreenshot() : undefined;
    const url = eventUrl(result.url);
    input.record({ kind: "stop", detail: result.reason, ...(url === undefined ? {} : { url }), ...(screenshot === undefined ? {} : { screenshot }) });
  }
  return {
    end: result.end,
    reason: result.reason,
    spentMs: session.spentMs(),
    pages: session.pages,
    hosts: session.visitedHosts(),
    loginWalls: session.siteLoginWalls(),
  };
}
