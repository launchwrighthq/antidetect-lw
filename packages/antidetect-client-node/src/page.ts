// The 0.2.0 page members of Session and Tab (browser-client spec 2.3 to 2.7), written over one tool
// call. Session and Tab run them over HTTP, FakeSession and FakeTab on scripted state, so all four
// share this code.

import { Capture } from "./capture.ts";
import { captchaState, solveCaptcha, SOLVE_CAPTCHA_TIMEOUT_MS } from "./captcha.ts";
import { Downloads, type DownloadPolicyKind, type DownloadPolicyOptions } from "./downloads.ts";
import { field, readAfter, withoutNone, type ToolArgs, type ToolDriver } from "./driver.ts";
import { NoSuchFrame } from "./errors.ts";
import { extensionMenuItems, runExtensionCommand, runExtensionMenuItem, type ExtensionMenuOptions } from "./extensions.ts";
import { Frame, frameIdOf, type EvaluateOptions, type FrameOptions, type WaitForFunctionOptions } from "./frame.ts";
import { Keyboard, Mouse, Touch } from "./input_devices.ts";
import type { TimeoutOptions } from "./locator.ts";
import { LocatorFactory } from "./locator_factory.ts";
import type { Response } from "./network.ts";
import * as pageScripts from "./page_scripts.ts";
import { Dialog, NavigationResult } from "./results.ts";
import type {
  Box,
  CaptchaStateEntry,
  CaptureSource,
  DialogAction,
  DialogRecord,
  ExtensionMenuItem,
  FrameEvent,
  FrameInfo,
  LoadState,
  LoadWaitState,
  SolveCaptchaResult,
} from "./types/results.ts";
import type { FileInput } from "./uploads.ts";
import { globMatches } from "./url_glob.ts";
import { NavigationWait, PopupWait, ResponseWait, type ResponseMatch, type TabLister, type WaitAction } from "./waits.ts";

export type { TimeoutOptions };

export const WAIT_TIMEOUT_MS = 30000;
const DIALOG_DELAY_MS: readonly [number, number] = [800, 2500];

export interface WaitOptions {
  wait?: LoadWaitState;
}

export interface CaptureOptions {
  urls?: readonly string[];
  resourceTypes?: readonly string[];
  sources?: readonly CaptureSource[];
  requestBodies?: boolean;
  responseBodies?: boolean;
  maxRequestBodyBytes?: number;
  maxResponseBodyBytes?: number;
  maxTotalBodyBytes?: number;
  rawHeaders?: boolean;
}

export interface DialogPolicyOptions {
  action?: DialogAction;
  promptText?: string;
  delayMs?: readonly [number, number];
}

export abstract class PageMembers<TTab extends { id: string }> extends LocatorFactory implements ToolDriver {
  abstract readonly profileId: string;

  abstract _tool(name: string, args: ToolArgs, waitMs?: number): Promise<unknown>;

  abstract _uploadPaths(files: readonly FileInput[]): Promise<string[]>;

  /** The session that lists the tabs of the profile. */
  abstract _tabHost(): TabLister<TTab>;

  abstract evaluate(script: string, arg?: unknown, options?: EvaluateOptions): Promise<unknown>;

  abstract mouseMove(x: number, y: number): Promise<void>;

  abstract screenshot(options?: FrameOptions & { ref?: string; clip?: Box }): Promise<Buffer>;

  /** The committed URL of the main frame. */
  async url(): Promise<string> {
    return field<string>(await this.loadState(), "url", "load_state");
  }

  async title(): Promise<string> {
    return (await this.evaluate(pageScripts.TITLE_SCRIPT)) as string;
  }

  get keyboard(): Keyboard {
    return new Keyboard(this);
  }

  get mouse(): Mouse {
    return new Mouse(this);
  }

  get touch(): Touch {
    return new Touch(this);
  }

  /** Go one history entry back. No back entry throws NoHistory. */
  goBack(options: WaitOptions = {}): Promise<NavigationResult> {
    return this.#history("go_back", options);
  }

  /** Go one history entry forward. No forward entry throws NoHistory. */
  goForward(options: WaitOptions = {}): Promise<NavigationResult> {
    return this.#history("go_forward", options);
  }

  reload(options: WaitOptions = {}): Promise<NavigationResult> {
    return this.#history("reload", options);
  }

  async loadState(): Promise<LoadState> {
    return (await this._tool("load_state", {})) as LoadState;
  }

  async waitForLoadState(options: TimeoutOptions & { state?: LoadWaitState } = {}): Promise<LoadState> {
    const timeoutMs = options.timeoutMs ?? WAIT_TIMEOUT_MS;
    return (await this._tool("wait_for_load_state", { state: options.state ?? "load", timeoutMs }, timeoutMs)) as LoadState;
  }

  /** Run action and return the next navigation it starts, after the load state wait. */
  expectNavigation(action: WaitAction, options: WaitOptions & TimeoutOptions = {}): Promise<NavigationResult> {
    return new NavigationWait(this, options.wait ?? "load", options.timeoutMs ?? WAIT_TIMEOUT_MS).run(action);
  }

  async waitForUrl(glob: string, options: WaitOptions & TimeoutOptions = {}): Promise<string> {
    const timeoutMs = options.timeoutMs ?? WAIT_TIMEOUT_MS;
    const result = await this._tool("wait_for_url", { url: glob, state: options.wait ?? "commit", timeoutMs }, timeoutMs);
    return field<string>(result, "url", "wait_for_url");
  }

  async waitForFunction(expression: string, arg?: unknown, options: WaitForFunctionOptions = {}): Promise<unknown> {
    const timeoutMs = options.timeoutMs ?? WAIT_TIMEOUT_MS;
    const args = withoutNone({
      expression: pageScripts.withArg(expression, arg),
      world: options.world ?? "isolated",
      frameId: frameIdOf(options.frame),
      pollingMs: options.pollingMs ?? 100,
      timeoutMs,
    });
    return field(await this._tool("wait_for_function", args, timeoutMs), "json", "wait_for_function");
  }

  frameEvents(options: { since?: number } = {}): Promise<FrameEvent[]> {
    return readAfter<FrameEvent>(this, "frame_events", "events", options.since);
  }

  async content(options: FrameOptions = {}): Promise<string> {
    const result = await this._tool("page_content", withoutNone({ frameId: frameIdOf(options.frame) }));
    return field<string>(result, "html", "page_content");
  }

  async frames(): Promise<Frame[]> {
    const infos = field<FrameInfo[]>(await this._tool("list_frames", {}), "frames", "list_frames");
    return infos.map((info) => new Frame(this, info));
  }

  /** The first frame whose URL matches the glob and whose name is name. */
  async frame(options: { url?: string; name?: string }): Promise<Frame> {
    const { url, name } = options;
    if (url === undefined && name === undefined) throw new TypeError("frame needs url or name");
    const found = (await this.frames()).find(
      (frame) => (url === undefined || globMatches(url, frame.url)) && (name === undefined || frame.name === name),
    );
    if (found !== undefined) return found;
    throw new NoSuchFrame("no_such_frame", `no frame with url ${JSON.stringify(url)} and name ${JSON.stringify(name)}`, null);
  }

  /** Arm a wait for a response whose URL matches the glob, run action, and return the response. */
  expectResponse(url: string, action: WaitAction, options: ResponseMatch & TimeoutOptions = {}): Promise<Response> {
    return new ResponseWait(this, url, options, options.timeoutMs ?? WAIT_TIMEOUT_MS).run(action);
  }

  /** Start a capture, or restart it: the log and the bodies clear. `await using` stops it. */
  async capture(options: CaptureOptions = {}): Promise<Capture> {
    const args = withoutNone({
      urls: copy(options.urls),
      resourceTypes: copy(options.resourceTypes),
      sources: copy(options.sources),
      captureRequestBodies: options.requestBodies ?? true,
      captureResponseBodies: options.responseBodies ?? true,
      maxRequestBodyBytes: options.maxRequestBodyBytes,
      maxResponseBodyBytes: options.maxResponseBodyBytes,
      maxTotalBodyBytes: options.maxTotalBodyBytes,
      rawHeaders: options.rawHeaders ?? true,
    });
    const startedAt = field<number>(await this._tool("start_network_capture", args), "startedAt", "capture");
    return new Capture(this, startedAt);
  }

  /** A Downloads handle with the policy armed. start, list, body, waitFor and cancel drive the download subsystem. */
  downloads(policy: DownloadPolicyKind = "memory", options: DownloadPolicyOptions = {}): Downloads {
    return new Downloads(this, policy, options);
  }

  async setDialogPolicy(options: DialogPolicyOptions = {}): Promise<void> {
    const [low, high] = options.delayMs ?? DIALOG_DELAY_MS;
    if (!(low >= 0 && low <= high)) throw new TypeError(`delayMs [${low}, ${high}] is not a range [low, high] with 0 <= low`);
    const args = { action: options.action ?? "dismiss", promptText: options.promptText, minDelayMs: low, maxDelayMs: high };
    await this._tool("set_dialog_policy", withoutNone(args));
  }

  async dialogs(options: { since?: number } = {}): Promise<Dialog[]> {
    const records = await readAfter<DialogRecord>(this, "read_dialogs", "dialogs", options.since);
    return records.map((record) => Dialog.fromJson(record));
  }

  /** Run action and return the tab that it opened (tabs spec 2.3). */
  expectPopup(action: WaitAction, options: TimeoutOptions = {}): Promise<TTab> {
    return new PopupWait(this._tabHost(), options.timeoutMs ?? WAIT_TIMEOUT_MS).run(action);
  }

  /** The captchas on the tab now: kind, frameId, host, siteKey, coveredBy and covering. It never clicks. */
  captchaState(): Promise<CaptchaStateEntry[]> {
    return captchaState(this);
  }

  /** Run the solver chain once on the tab. A provider receives the page URL, the site key and captcha images. */
  solveCaptcha(options: TimeoutOptions = {}): Promise<SolveCaptchaResult> {
    return solveCaptcha(this, options.timeoutMs ?? SOLVE_CAPTCHA_TIMEOUT_MS);
  }

  /** Fire a chrome.commands command with this tab, as its shortcut does. The page does not get the key chord. */
  runExtensionCommand(extension: string, command: string): Promise<void> {
    return runExtensionCommand(this, extension, command);
  }

  /** Right-click the viewport point and read the extension items of the context menu. The page gets contextmenu. */
  extensionMenuItems(x: number, y: number, options: ExtensionMenuOptions = {}): Promise<ExtensionMenuItem[]> {
    return extensionMenuItems(this, x, y, options);
  }

  /** Right-click the viewport point and run one extension item with the context there. */
  runExtensionMenuItem(x: number, y: number, extension: string, item: string, options: ExtensionMenuOptions = {}): Promise<void> {
    return runExtensionMenuItem(this, x, y, extension, item, options);
  }

  _locatorScope(): [ToolDriver, string | null] {
    return [this, null];
  }

  async #history(tool: string, options: WaitOptions): Promise<NavigationResult> {
    const result = await this._tool(tool, { waitUntil: options.wait ?? "load" });
    return new NavigationResult(field<string>(result, "url", tool));
  }
}

function copy<T>(values: readonly T[] | undefined): T[] | undefined {
  return values === undefined ? undefined : [...values];
}
