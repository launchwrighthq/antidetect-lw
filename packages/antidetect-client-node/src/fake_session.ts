// FakeSession: the Session signatures on scripted state, for consumer unit tests (python-client
// spec 2.7, tabs spec D4). It scripts and drives its pinned tab, the default tab at open. calls
// holds the calls of every FakeTab of the session too, each with its tab. The extension members run
// over the state that extensionAutomation, addExtension, addExtensionPrompt, addExtensionMenuItem
// and queueExtensionSurface script (fake_extensions.ts).

import { BACKUP_TIMEOUT_MS, jobError, type BackupOptions } from "./backups.ts";
import { writePrivateFile } from "./cookie_files.ts";
import { PassphraseTooShort } from "./errors.ts";
import type { ToolArgs } from "./driver.ts";
import { AnswerBook, type FakeCall, type Handler } from "./fake_answers.ts";
import { FakeBackups } from "./fake_backups.ts";
import { FakeCookieJar } from "./fake_cookies.ts";
import { FakeExtensions } from "./fake_extensions.ts";
import type { FakeSessionSide } from "./fake_page_api.ts";
import { FakeProxyRules } from "./fake_proxy_rules.ts";
import { FakeScriptedPage } from "./fake_scripted_page.ts";
import { FakeTab } from "./fake_tab.ts";
import { FakeTabSet, type FakeTabPage } from "./fake_tabs.ts";
import { exportBytes } from "./fake_transfers.ts";
import { withProfileMembers } from "./profile_members.ts";
import type { ExportOptions } from "./transfers.ts";
import type { BackupEntry, BackupJob, Cookie, ExtensionCommandInfo, ExtensionEntry, ExtensionMenuItem, ExtensionSiteAccess, HideResult, ProfileDisplay, ShowResult, TabInfo, TabKind } from "./types/results.ts";
import type { TabLister } from "./waits.ts";

const MIN_PASSPHRASE_LENGTH = 12;

export interface FakeSessionOptions {
  profileId?: string;
  ephemeral?: boolean;
}

/** The fields of a scripted extension. loaded false puts it in the library only. */
export interface ExtensionScript {
  action?: "popup" | "click" | null;
  sidePanel?: boolean;
  worker?: boolean;
  optionsPage?: boolean;
  commands?: readonly ExtensionCommandInfo[];
  siteAccess?: ExtensionSiteAccess | null;
  permissions?: readonly string[];
  loaded?: boolean;
}

export interface ExtensionMenuItemScript {
  type?: ExtensionMenuItem["type"];
  parentId?: string | null;
  checked?: boolean;
  enabled?: boolean;
}

export class FakeSession extends withProfileMembers<FakeTab, typeof FakeScriptedPage>(FakeScriptedPage) implements FakeSessionSide {
  profileId: string;
  ephemeral: boolean;
  closed = false;
  /** Where the fake window is: visible at open, then what show and hide set. */
  display: ProfileDisplay = "visible";
  readonly calls: FakeCall[] = [];
  /** The bytes of each { name, data } upload, by its fake path. */
  readonly uploads = new Map<string, Uint8Array>();
  readonly _sessionAnswers = new AnswerBook();
  readonly _cookieJar = new FakeCookieJar();
  readonly _tabSet = new FakeTabSet();
  readonly _extensions = new FakeExtensions(this._tabSet);
  readonly _proxyRules = new FakeProxyRules(this._tabSet);
  readonly _backups = new FakeBackups();
  readonly _profileHandlers: ReadonlyMap<string, Handler>;
  readonly #tabId: string;

  constructor(options: FakeSessionOptions = {}) {
    super();
    this.profileId = options.profileId ?? "fake-profile";
    this.ephemeral = options.ephemeral ?? false;
    this.#tabId = this._tabSet.default()!.tabId;
    this._profileHandlers = new Map(
      Object.entries({
        ...this._cookieJar.tools(),
        ...this._extensions.tools(),
        ...this._proxyRules.tools(),
        list_tabs: () => this.#listTabs(),
        new_tab: (args: ToolArgs) => this.#newTab(args),
        close_tab: (args: ToolArgs) => this.#closeTab(args),
        pin_tab: (args: ToolArgs) => this.#pinTab(args, true),
        unpin_tab: (args: ToolArgs) => this.#pinTab(args, false),
        move_tab: (args: ToolArgs) => this.#moveTab(args),
      }),
    );
  }

  get cookies(): Cookie[] {
    return this._cookieJar.cookies;
  }

  /** The id of the pinned tab. A call after that tab closes throws NoSuchTab. */
  get tabId(): string {
    return this.#tabId;
  }

  /** The extension switch of the profile. It starts off, as on a new profile. */
  get extensionAutomation(): boolean {
    return this._extensions.automation;
  }

  set extensionAutomation(enabled: boolean) {
    this._extensions.automation = enabled;
  }

  /** Script an extension and return its extensions() entry. */
  addExtension(extensionId: string, name = "Fake extension", script: ExtensionScript = {}): ExtensionEntry {
    const loaded = script.loaded ?? true;
    const action = script.action === undefined ? "popup" : script.action;
    const entry: ExtensionEntry = {
      id: extensionId,
      name,
      version: "1.0.0",
      manifestVersion: 3,
      action: action === null ? null : { title: name, popup: action === "popup" },
      sidePanel: script.sidePanel ?? false,
      worker: script.worker ?? true,
      optionsPage: script.optionsPage ?? false,
      commands: (script.commands ?? []).map((command) => ({ ...command })),
      siteAccess: script.siteAccess === undefined ? "on_all_sites" : script.siteAccess,
      loaded,
      inLaunchSet: loaded,
      source: loaded ? "profile" : null,
    };
    this._extensions.entries.set(extensionId, entry);
    this._extensions.permissions.set(extensionId, [...(script.permissions ?? [])]);
    return entry;
  }

  /** Open a permission prompt of the extension and return its id. */
  addExtensionPrompt(extensionId: string, permissions: readonly string[] = [], origins: readonly string[] = []): string {
    const prompts = this._extensions.prompts;
    const id = `prompt-${prompts.length + 1}`;
    prompts.push({ id, extensionId, kind: "permissions", permissions: [...permissions], origins: [...origins], since: "2026-12-14T00:00:00.000Z" });
    return id;
  }

  /** Add an extension item to the context menu at every point. */
  addExtensionMenuItem(extensionId: string, itemId: string, title: string, script: ExtensionMenuItemScript = {}): void {
    this._extensions.menuItems.push({
      extensionId,
      id: itemId,
      parentId: script.parentId ?? null,
      title,
      type: script.type ?? "normal",
      checked: script.checked ?? false,
      enabled: script.enabled ?? true,
    });
  }

  /** Queue a surface that the next matching wait_for_extension_surface opens. */
  queueExtensionSurface(extensionId: string, kind: TabKind, url: string): void {
    this._extensions.queued.push({ extensionId, kind, url });
  }

  /** The answer, or else the cookies that addCookies wrote. */
  async getCookies(options: { urls?: readonly string[] } = {}): Promise<Cookie[]> {
    this._record("get_cookies", { urls: options.urls });
    this._checkOpen();
    if (this._answerBook("get_cookies").has("get_cookies")) return this._take("get_cookies") as Cookie[];
    return this._cookieJar.matching(options.urls);
  }

  /**
   * The answer, or else a done job and a manual backup, live while the session is open. With wait,
   * a failed job throws the error of its code, as Session.backup does.
   */
  async backup(options: BackupOptions = {}): Promise<BackupJob> {
    const { wait = true, timeout = BACKUP_TIMEOUT_MS } = options;
    this._record("backup", { wait, timeout });
    const job = this._answerBook("backup").has("backup") ? (this._take("backup") as BackupJob) : this._backups.backUp(this.profileId, !this.closed);
    if (wait && job.state === "failed") throw jobError(job);
    return job;
  }

  /** The answer, or else the backups of backup(), newest first. */
  async listBackups(): Promise<BackupEntry[]> {
    this._record("list_backups", {});
    if (this._answerBook("list_backups").has("list_backups")) return this._take("list_backups") as BackupEntry[];
    return this._backups.entries.map((entry) => ({ ...entry }));
  }

  /**
   * The answer, or else a done export job. downloadTo gets a fake export file that
   * FakeClient.importProfile reads. With wait, a failed job throws the error of its code.
   */
  async export(options: ExportOptions): Promise<BackupJob> {
    const { passphrase, includeSecrets = true, wait = true, timeout = BACKUP_TIMEOUT_MS, downloadTo } = options;
    this._record("export", { passphrase, includeSecrets, wait, timeout, downloadTo });
    if (downloadTo !== undefined && !wait) throw new TypeError("downloadTo needs wait: the file exists once the job is done");
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) throw new PassphraseTooShort("passphrase_too_short", `the passphrase needs ${MIN_PASSPHRASE_LENGTH} characters`, 422);
    const job = this._answerBook("export").has("export") ? (this._take("export") as BackupJob) : this._backups.export(this.profileId);
    if (wait && job.state === "failed") throw jobError(job);
    if (downloadTo !== undefined) await writePrivateFile(downloadTo, exportBytes(this.profileId));
    return job;
  }

  /** The answer, or else a live move to the desktop, which sets display. */
  async show(): Promise<ShowResult> {
    return this.#move("show", { id: this.profileId, display: "visible", restarted: false });
  }

  /** The answer, or else a move off the desktop, which sets display. */
  async hide(): Promise<HideResult> {
    return this.#move("hide", { id: this.profileId, display: "hidden" });
  }

  async close(): Promise<void> {
    this._record("close", {});
    this.closed = true;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  get _page(): FakeTabPage {
    return this._tabSet.page(this.#tabId);
  }

  _fakeSession(): FakeSessionSide {
    return this;
  }

  _tabFor(info: TabInfo): FakeTab {
    return new FakeTab(this, info);
  }

  _tabHost(): TabLister<FakeTab> {
    return this;
  }

  #move<T extends HideResult>(action: "show" | "hide", moved: T): T {
    this._record(action, {});
    this._checkOpen();
    const result = this._answerBook(action).has(action) ? (this._take(action) as T) : moved;
    this.display = result.display;
    return result;
  }

  #listTabs(): { tabs: TabInfo[] } {
    const infos = this._tabSet.infos();
    return { tabs: this._extensions.automation ? infos : infos.filter((info) => info.kind === "tab") };
  }

  #newTab(args: ToolArgs): { tab: TabInfo } {
    const rule = args.proxy === undefined ? null : this._proxyRules.newTabRule(args.proxy);
    const page = this._tabSet.open(Boolean(args.window ?? true));
    page.proxyRule = rule;
    return { tab: this._tabSet.info(page.tabId) };
  }

  #closeTab(args: ToolArgs): { ok: true } {
    this._tabSet.close(String(args.tab));
    return { ok: true };
  }

  #pinTab(args: ToolArgs, pinned: boolean): { tab: TabInfo } {
    this._tabSet.setPinned(String(args.tab), pinned);
    return { tab: this._tabSet.info(String(args.tab)) };
  }

  #moveTab(args: ToolArgs): { tab: TabInfo } {
    this._tabSet.move(String(args.tab), args.index, args.window);
    return { tab: this._tabSet.info(String(args.tab)) };
  }
}
