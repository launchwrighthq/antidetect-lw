// The members that act on the whole profile: cookies, the tab list (tabs spec 2.2), the domain
// proxies (proxy_rules.ts) and the extensions (extensions.ts). Session and FakeSession share this code through withProfileMembers.
// A profile-wide tool never takes a tab, so a Tab does not have these members.

import { field, withoutNone, type ToolArgs } from "./driver.ts";
import { NoSuchTab } from "./errors.ts";
import * as extensions from "./extensions.ts";
import type { OpenExtensionPageOptions, WaitForExtensionSurfaceOptions } from "./extensions.ts";
import { proxyArgument, type ProxyInput } from "./proxy.ts";
import * as proxyRules from "./proxy_rules.ts";
import type {
  CookieInput,
  ExtensionBackgroundContext,
  ExtensionEntry,
  ExtensionPrompt,
  ExtensionSiteAccess,
  InstallExtensionToolResult,
  ProxyRulesDto,
  SetCookieResult,
  SetDomainProxyResult,
  TabInfo,
} from "./types/results.ts";

// The tools that take no tab: profileWideTools of contracts/src/mcpTools.ts.
export const PROFILE_WIDE_TOOLS: ReadonlySet<string> = new Set([
  "list_profiles",
  "get_cookies",
  "set_cookies",
  "clear_cookies",
  "list_tabs",
  "new_tab",
  ...extensions.EXTENSION_PROFILE_TOOLS,
  ...proxyRules.PROXY_PROFILE_TOOLS,
]);

export interface ProfileTab {
  readonly id: string;
  navigate(url: string): Promise<unknown>;
}

interface ToolRunner {
  _tool(name: string, args: ToolArgs, waitMs?: number): Promise<unknown>;
}

// A mixin base must take a rest parameter of any[] (TypeScript rule for mixin classes).
type AbstractBase = abstract new (...args: any[]) => ToolRunner;

/** Add the profile-wide members to Base. _tabFor turns a TabInfo into the tab type of the host. */
export function withProfileMembers<TTab extends ProfileTab, TBase extends AbstractBase>(Base: TBase) {
  abstract class ProfileMembers extends Base {
    abstract _tabFor(info: TabInfo): TTab;

    /** Write cookies with every field, httpOnly included. One result per cookie. */
    async addCookies(cookies: readonly CookieInput[]): Promise<SetCookieResult[]> {
      if (cookies.length === 0) throw new TypeError("addCookies needs at least one cookie");
      const result = await this._tool("set_cookies", { cookies: cookies.map((cookie) => ({ ...cookie })) });
      return field<SetCookieResult[]>(result, "results", "set_cookies");
    }

    async clearCookies(options: { domain?: string; name?: string } = {}): Promise<number> {
      const result = await this._tool("clear_cookies", withoutNone({ domain: options.domain, name: options.name }));
      return field<number>(result, "removed", "clear_cookies");
    }

    /** The open tabs in the order they opened. */
    async tabs(): Promise<TTab[]> {
      const infos = field<TabInfo[]>(await this._tool("list_tabs", {}), "tabs", "list_tabs");
      return infos.map((info) => this._tabFor(info));
    }

    /**
     * Open a tab, in a new window by default, or in the background of the last active one. With
     * url, return after the tab navigates to url and the page loads (tabs spec D5). With proxy,
     * the tab has its own proxy before its first request, as Tab.setProxy sets it.
     */
    async newTab(options: { url?: string; window?: boolean; proxy?: ProxyInput } = {}): Promise<TTab> {
      const args: ToolArgs = { window: options.window ?? true };
      if (options.proxy !== undefined) args.proxy = proxyArgument(options.proxy);
      const result = await this._tool("new_tab", args, options.proxy === undefined ? undefined : proxyRules.PROXY_SET_WAIT_MS);
      const tab = this._tabFor(field<TabInfo>(result, "tab", "new_tab"));
      if (options.url !== undefined) await tab.navigate(options.url);
      return tab;
    }

    async tab(id: string): Promise<TTab> {
      const found = (await this.tabs()).find((tab) => tab.id === id);
      if (found === undefined) throw new NoSuchTab("no_such_tab", `no open tab ${id}`, null);
      return found;
    }

    /**
     * Send each request to the domains and their subdomains through proxy, in every tab. The rule
     * wins over a tab proxy and stays with the profile. The same domains again replace the proxy
     * of their rule.
     */
    setDomainProxy(domains: readonly string[], proxy: ProxyInput): Promise<SetDomainProxyResult> {
      return proxyRules.setDomainProxy(this, domains, proxy);
    }

    /** Take the domains out of their rules. Returns the domains that were in a rule. */
    clearDomainProxy(domains: readonly string[]): Promise<string[]> {
      return proxyRules.clearDomainProxy(this, domains);
    }

    /** The profile proxy, the domain rules and the tab proxies, with no username or password. */
    listProxies(): Promise<ProxyRulesDto> {
      return proxyRules.listProxies(this);
    }

    /**
     * The extensions of the launch set and the extensions the browser holds now
     * (extension-automation spec 2.8). It also works on a stopped profile.
     */
    extensions(): Promise<ExtensionEntry[]> {
      return extensions.listExtensions(this);
    }

    /** Add a store link, a store id, or an absolute .crx or folder path to the library, on for this profile only. */
    installExtension(source: string): Promise<InstallExtensionToolResult> {
      return extensions.installExtension(this, source);
    }

    /** Turn the extension on or off for this profile. A running profile loads or unloads it at once. */
    setExtensionEnabled(extension: string, enabled: boolean): Promise<ExtensionEntry> {
      return extensions.setExtensionEnabled(this, extension, enabled);
    }

    /** Clear the data of the extension in this profile at its next launch. Returns "next_launch". */
    removeExtensionData(extension: string): Promise<string> {
      return extensions.removeExtensionData(this, extension);
    }

    /** Click the toolbar button, as a person does. Returns the popup, or null when the extension got action.onClicked. */
    async clickExtensionAction(extension: string, options: { window?: string } = {}): Promise<TTab | null> {
      const popup = await extensions.clickExtensionAction(this, extension, options.window);
      return popup === null ? null : this.tab(popup);
    }

    /** Open the options page, or path in the extension, in a new window or a background tab. */
    async openExtensionPage(extension: string, options: OpenExtensionPageOptions = {}): Promise<TTab> {
      return this.tab(await extensions.openExtensionPage(this, extension, options));
    }

    async openExtensionSidePanel(extension: string, options: { window?: string } = {}): Promise<TTab> {
      return this.tab(await extensions.openExtensionSidePanel(this, extension, options.window));
    }

    /** Wait for a surface that is not open at the call, such as the confirm window of a wallet. */
    async waitForExtensionSurface(options: WaitForExtensionSurfaceOptions = {}): Promise<TTab> {
      return this._tabFor(await extensions.waitForExtensionSurface(this, options));
    }

    /** Run script in the service worker or the offscreen document, with chrome.* access. A stopped worker starts first. */
    evaluateExtensionBackground(extension: string, script: string, options: { context?: ExtensionBackgroundContext } = {}): Promise<unknown> {
      return extensions.evaluateExtensionBackground(this, extension, script, options.context ?? "worker");
    }

    /** The open permission prompts: id, extensionId, kind, permissions, origins and since. */
    readExtensionPrompts(): Promise<ExtensionPrompt[]> {
      return extensions.readExtensionPrompts(this);
    }

    answerExtensionPrompt(id: string, accept: boolean): Promise<boolean> {
      return extensions.answerExtensionPrompt(this, id, accept);
    }

    /** Set the host access as the puzzle menu does. on_site needs the url of the site. */
    setExtensionSiteAccess(extension: string, access: ExtensionSiteAccess, options: { url?: string } = {}): Promise<ExtensionSiteAccess> {
      return extensions.setExtensionSiteAccess(this, extension, access, options.url);
    }
  }
  return ProfileMembers;
}
