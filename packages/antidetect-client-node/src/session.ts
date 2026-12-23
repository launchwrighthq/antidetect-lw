// One launched profile, driven through POST /api/profiles/:id/tools/:name (python-client spec 2.3,
// 2.6). The session pins the tab that is the default at open, and each tab-scoped call carries its
// id (tabs spec D4). The engine default moves to a new window or a popup; the pinned tab does not.

import * as backups from "./backups.ts";
import * as transfers from "./transfers.ts";
import { field, type ToolArgs } from "./driver.ts";
import { AntidetectError, NotLaunched } from "./errors.ts";
import { PageApi } from "./page_api.ts";
import { PROFILE_WIDE_TOOLS, withProfileMembers } from "./profile_members.ts";
import { Tab } from "./tab.ts";
import type { Transport } from "./transport.ts";
import type { BackupEntry, BackupJob, Cookie, HideResult, ProfileDisplay, ShowResult, TabInfo } from "./types/results.ts";
import { UploadFolder, type FileInput } from "./uploads.ts";
import type { TabLister } from "./waits.ts";

// A tool that waits in the daemon gets this much more HTTP time than its own wait.
const WAIT_MARGIN_MS = 10000;

export class Session extends withProfileMembers<Tab, typeof PageApi<Tab>>(PageApi) {
  readonly profileId: string;
  readonly ephemeral: boolean;
  readonly #transport: Transport;
  readonly #uploads = new UploadFolder();
  #closed = false;
  #tabId: string | null = null;

  constructor(transport: Transport, profileId: string, ephemeral: boolean) {
    super();
    this.profileId = profileId;
    this.ephemeral = ephemeral;
    this.#transport = transport;
  }

  /** The id of the pinned tab. A call after that tab closes throws NoSuchTab. */
  get tabId(): string {
    if (this.#tabId === null) throw new NotLaunched("not_launched", `the session of ${this.profileId} has no tab`, null);
    return this.#tabId;
  }

  /** Pin the tab that list_tabs marks default. */
  async _pinTab(): Promise<void> {
    const infos = field<TabInfo[]>(await this._tool("list_tabs", {}), "tabs", "list_tabs");
    const found = infos.find((info) => info.default);
    if (found === undefined) throw new AntidetectError("no_default_tab", `list_tabs of ${this.profileId} marks no tab default`, null);
    this.#tabId = found.id;
  }

  async getCookies(options: { urls?: readonly string[] } = {}): Promise<Cookie[]> {
    const args = options.urls === undefined ? {} : { urls: [...options.urls] };
    return field<Cookie[]>(await this._tool("get_cookies", args), "cookies", "get_cookies");
  }

  /**
   * Back up the profile into the backup folder of the core and return the job. A running profile
   * backs up live and keeps running. wait (default true) polls the job once a second until it ends,
   * up to timeout ms. A failed job throws the error of its code, such as LiveCopyTorn.
   */
  backup(options: backups.BackupOptions = {}): Promise<BackupJob> {
    return backups.backUp(this.#transport, this.profileId, options);
  }

  /** The backups of the profile, newest first: id, kind, live, size and createdAt each. */
  listBackups(): Promise<BackupEntry[]> {
    return backups.listBackups(this.#transport, this.profileId);
  }

  /**
   * Export the profile to one encrypted .adprofile file and return the job. The file goes to the
   * export folder of the core machine. wait (default true) polls the job once a second until it
   * ends, up to timeout ms. A failed job throws the error of its code. downloadTo then fetches the
   * file to that local path.
   */
  export(options: transfers.ExportOptions): Promise<BackupJob> {
    return transfers.exportProfile(this.#transport, this.profileId, options);
  }

  /**
   * Move the running profile to the desktop. restarted is true when the engine has no live move, so
   * the daemon restarted the browser. The session then pins the new default tab and dismisses
   * dialogs again, as at open.
   */
  async show(): Promise<ShowResult> {
    const result = await this.#move("show");
    const restarted = field<boolean>(result, "restarted", "show");
    if (restarted) {
      await this._pinTab();
      await this.setDialogPolicy({ action: "dismiss" });
    }
    return { id: this.profileId, display: field<ProfileDisplay>(result, "display", "show"), restarted };
  }

  /** Move the running profile off the desktop. The page keeps running, and each member works on it. A hidden profile stays hidden. */
  async hide(): Promise<HideResult> {
    return { id: this.profileId, display: field<ProfileDisplay>(await this.#move("hide"), "display", "hide") };
  }

  /**
   * Stop the profile. The daemon deletes an ephemeral one. A second close does nothing. A profile
   * the daemon no longer holds counts as stopped. Any other failure goes up, and the session stays
   * open for a retry.
   */
  async close(): Promise<void> {
    if (this.#closed) return;
    try {
      await this.#transport.request("POST", this.#route("stop"));
    } catch (error) {
      if (!(error instanceof AntidetectError) || error.status !== 404) throw error;
    }
    this.#closed = true;
    this.#uploads.close();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  _uploadPaths(files: readonly FileInput[]): Promise<string[]> {
    return this.#uploads.paths(files);
  }

  _tabFor(info: TabInfo): Tab {
    return new Tab(this, info);
  }

  _tabHost(): TabLister<Tab> {
    return this;
  }

  _tool(name: string, args: ToolArgs, waitMs?: number): Promise<unknown> {
    return this._send(name, PROFILE_WIDE_TOOLS.has(name) ? args : { ...args, tab: this.tabId }, waitMs);
  }

  /** Run the tool with args as they are, so a profile-wide tool or a Tab sets the tab. */
  async _send(name: string, args: ToolArgs, waitMs?: number): Promise<unknown> {
    this.#checkOpen();
    const timeoutMs = waitMs === undefined ? undefined : Math.max(this.#transport.timeoutMs, waitMs + WAIT_MARGIN_MS);
    return this.#transport.request("POST", this.#route(`tools/${name}`), args, timeoutMs);
  }

  #route(action: string): string {
    return `/api/profiles/${encodeURIComponent(this.profileId)}/${action}`;
  }

  #checkOpen(): void {
    if (this.#closed) throw new NotLaunched("not_launched", `the session of ${this.profileId} is closed`, null);
  }

  /** The show route launches an idle profile, so a closed session sends no request. */
  async #move(action: "show" | "hide"): Promise<unknown> {
    this.#checkOpen();
    return this.#transport.request("POST", this.#route(action));
  }
}
