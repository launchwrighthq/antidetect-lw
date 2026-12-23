// The page members of FakeSession and FakeTab on one tab's scripted page (python-client spec 2.7,
// browser-client spec 2.8). A 0.1.0 member records its snake_case name with its arguments and
// plays its scripted answer. Every 0.2.0 member runs the shared page code over _tool, which runs
// the tools of the fake page and records each tool with its arguments.

import { fileURLToPath } from "node:url";
import type { ToolArgs } from "./driver.ts";
import { NotLaunched } from "./errors.ts";
import { AnswerBook, checkAnswerName, type FakeCall, type Handler } from "./fake_answers.ts";
import type { FakeTab } from "./fake_tab.ts";
import type { FakeTabPage, FakeTabSet } from "./fake_tabs.ts";
import { frameIdOf, type EvaluateOptions } from "./frame.ts";
import { PageMembers, type TimeoutOptions, type WaitOptions } from "./page.ts";
import type { ScreenshotOptions, WaitForOptions } from "./page_api.ts";
import { PROFILE_WIDE_TOOLS } from "./profile_members.ts";
import { NavigationResult } from "./results.ts";
import type { ConsoleMessage, NetworkRequest, PointerButton, Snapshot, TabInfo } from "./types/results.ts";
import type { FileInput } from "./uploads.ts";
import { isRecord } from "./values.ts";

const TAB_STRIP_TOOLS = ["close_tab", "pin_tab", "unpin_tab", "move_tab"];
const TAB_PROXY_TOOLS = ["set_tab_proxy", "clear_tab_proxy"];
// The answers of the profile-wide members and of the tools above live on the session, not on a tab.
const PROFILE_ANSWERS: ReadonlySet<string> = new Set([...PROFILE_WIDE_TOOLS, ...TAB_STRIP_TOOLS, ...TAB_PROXY_TOOLS, "backup", "list_backups", "export"]);

/** The session side that a fake page runs on. */
export interface FakeSessionSide {
  readonly profileId: string;
  readonly closed: boolean;
  readonly uploads: Map<string, Uint8Array>;
  readonly _sessionAnswers: AnswerBook;
  readonly _profileHandlers: ReadonlyMap<string, Handler>;
  readonly _tabSet: FakeTabSet;
  _tabFor(info: TabInfo): FakeTab;
}

export abstract class FakePageApi extends PageMembers<FakeTab> {
  abstract readonly calls: FakeCall[];

  /** The scripted page of the tab. A closed tab throws NoSuchTab. */
  abstract get _page(): FakeTabPage;

  abstract _fakeSession(): FakeSessionSide;

  /** Script the answer of a member or a tool, by its snake_case name. */
  answer(name: string, value: unknown): void {
    checkAnswerName(this, name, this._isTool(name));
    this._answerBook(name).add(name, value);
  }

  /** The answer is the committed URL, a NavigationResult, or { url, status }. With no answer, url commits with status 200. */
  async navigate(url: string, options: WaitOptions = {}): Promise<NavigationResult> {
    const page = this._openCheck("navigate", { url, wait: options.wait ?? "load" });
    const value = this._answerBook("navigate").has("navigate") ? this._take("navigate") : new NavigationResult(url, 200);
    const result =
      value instanceof NavigationResult
        ? value
        : isRecord(value)
          ? NavigationResult.fromJson(value as { url: string; status?: number })
          : new NavigationResult(String(value));
    page.state.commit(result.url, result.status);
    return result;
  }

  async snapshot(): Promise<Snapshot> {
    return this._call("snapshot", {}) as Snapshot;
  }

  async screenshot(options: ScreenshotOptions = {}): Promise<Buffer> {
    const value = this._call("screenshot", { ref: options.ref, clip: options.clip, frame: frameIdOf(options.frame) });
    return value instanceof Uint8Array && !Buffer.isBuffer(value) ? Buffer.from(value) : (value as Buffer);
  }

  async click(ref: string): Promise<void> {
    this._act("click", { ref });
  }

  async doubleClick(ref: string): Promise<void> {
    this._act("double_click", { ref });
  }

  async hover(ref: string): Promise<void> {
    this._act("hover", { ref });
  }

  async type(ref: string, text: string): Promise<void> {
    this._act("type", { ref, text });
  }

  async pressKey(ref: string, key: string): Promise<void> {
    this._act("press_key", { ref, key });
  }

  async scroll(deltaX: number, deltaY: number, options: { ref?: string } = {}): Promise<void> {
    this._act("scroll", { deltaX, deltaY, ref: options.ref });
  }

  async mouseMove(x: number, y: number): Promise<void> {
    this._act("mouse_move", { x, y });
  }

  async clickAt(x: number, y: number, options: { button?: PointerButton } = {}): Promise<void> {
    this._act("click_at", { x, y, button: options.button ?? "left" });
  }

  async waitFor(options: WaitForOptions = {}): Promise<void> {
    this._act("wait_for", { text: options.text, ref: options.ref, networkIdle: options.networkIdle ?? false, timeoutMs: options.timeoutMs ?? 5000 });
  }

  async evaluate(script: string, arg?: unknown, options: EvaluateOptions = {}): Promise<unknown> {
    return this._call("evaluate", { script, arg, world: options.world ?? "isolated", frame: frameIdOf(options.frame) });
  }

  override async title(): Promise<string> {
    const page = this._openCheck("title", {});
    if (this._answerBook("title").has("title") || page.state.title === null) return this._take("title") as string;
    return page.state.title;
  }

  async inputValue(selector: string): Promise<string | null> {
    const page = this._openCheck("input_value", { selector });
    if (this._answerBook("input_value").has("input_value") || page.inputs === null) return this._take("input_value") as string | null;
    return page.inputs.get(selector) ?? null;
  }

  async count(selector: string): Promise<number> {
    const page = this._openCheck("count", { selector });
    if (this._answerBook("count").has("count") || page.inputs === null) return this._take("count") as number;
    return page.inputs.has(selector) ? 1 : 0;
  }

  async innerText(options: { selector?: string } = {}): Promise<string> {
    const selector = options.selector ?? "body";
    const page = this._openCheck("inner_text", { selector });
    if (this._answerBook("inner_text").has("inner_text") || page.text === null || selector !== "body") return this._take("inner_text") as string;
    return page.text;
  }

  async setInputFiles(ref: string, paths: readonly FileInput[], options: TimeoutOptions = {}): Promise<void> {
    this._act("set_input_files", { ref, paths: await this._uploadPaths(paths), timeoutMs: options.timeoutMs ?? 5000 });
  }

  async dropFiles(ref: string, paths: readonly string[]): Promise<void> {
    this._act("drop_files", { ref, paths: [...paths] });
  }

  async readConsole(): Promise<ConsoleMessage[]> {
    return this._call("read_console", {}) as ConsoleMessage[];
  }

  async readNetwork(): Promise<NetworkRequest[]> {
    return this._call("read_network", {}) as NetworkRequest[];
  }

  /** Records the sleep and returns at once. */
  async sleep(ms: number): Promise<void> {
    this._record("sleep", { ms });
  }

  /** A { name, data } file becomes a fake path, and uploads maps the path to the bytes. */
  async _uploadPaths(files: readonly FileInput[]): Promise<string[]> {
    if (!Array.isArray(files)) throw new TypeError("files is a list of paths or { name, data } files, not one file");
    const uploads = this._fakeSession().uploads;
    return files.map((file: FileInput) => {
      if (typeof file === "string") return file;
      if (file instanceof URL) return fileURLToPath(file);
      const path = `/fake-uploads/${uploads.size + 1}/${file.name}`;
      uploads.set(path, file.data);
      return path;
    });
  }

  async _tool(name: string, args: ToolArgs, _waitMs?: number): Promise<unknown> {
    this.calls.push([name, { ...args }]);
    this._checkOpen();
    let handler = this._fakeSession()._profileHandlers.get(name);
    let toolArgs = args;
    if (handler === undefined) {
      // The tab chose the page, so a page tool keeps no tab in its state.
      handler = this._page.handlers.get(name);
      const { tab: _tab, ...pageArgs } = args;
      toolArgs = pageArgs;
    }
    if (this._answerBook(name).has(name) || handler === undefined) return this._take(name);
    const result = handler(toolArgs);
    return result === undefined || result === null ? this._take(name) : result;
  }

  protected _answerBook(name: string): AnswerBook {
    return PROFILE_ANSWERS.has(name) ? this._fakeSession()._sessionAnswers : this._page.answers;
  }

  protected _isTool(name: string): boolean {
    return this._fakeSession()._profileHandlers.has(name) || this._page.handlers.has(name);
  }

  protected _record(name: string, args: ToolArgs): void {
    this.calls.push([name, args]);
  }

  protected _take(name: string): unknown {
    return this._answerBook(name).take(name, this.constructor.name);
  }

  /** Record the call, then give the page of an open session and an open tab. */
  protected _openCheck(name: string, args: ToolArgs): FakeTabPage {
    this._record(name, args);
    this._checkOpen();
    return this._page;
  }

  protected _checkOpen(): void {
    const session = this._fakeSession();
    if (session.closed) throw new NotLaunched("not_launched", `the session of ${session.profileId} is closed`, null);
  }

  protected _call(name: string, args: ToolArgs): unknown {
    this._openCheck(name, args);
    return this._take(name);
  }

  protected _act(name: string, args: ToolArgs): void {
    this._openCheck(name, args);
    if (this._answerBook(name).has(name)) this._take(name);
  }
}
