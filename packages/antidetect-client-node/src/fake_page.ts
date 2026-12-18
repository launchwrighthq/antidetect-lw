// Scripted page state of one tab and its page, frame and dialog tools (browser-client spec 2.5 to
// 2.7). The main frame is f1. A navigation that addNavigation queues happens when a wait needs it:
// wait_for_load_state with a higher minNavigationCount, or wait_for_url with a URL that does not
// match yet. A wait with nothing queued throws TimeoutError at once. Each commit adds a history
// entry after the current one, as a link does; go_back and go_forward move along the entries.

import type { ToolArgs } from "./driver.ts";
import { NoHistory, TimeoutError } from "./errors.ts";
import type { Handler } from "./fake_answers.ts";
import { FakeHeldInput } from "./fake_input.ts";
import type { DialogAction, FrameEventKind, FrameInfo, LoadState } from "./types/results.ts";
import { globMatches } from "./url_glob.ts";

export const MAIN_FRAME = "f1";
// Input tools whose gesture leaves no state the fake needs to keep.
const INSTANT_INPUT_TOOLS = [
  "click_at", "double_click_at", "mouse_drag", "mouse_press", "keyboard_press", "keyboard_type",
  "keyboard_insert_text", "touch_pinch", "touch_rotate",
];
const CURSOR_PAGE = 500;

/** The set_dialog_policy arguments of the tab: dialogPolicy of a fake page. */
export interface DialogPolicyArgs {
  action: DialogAction;
  promptText?: string;
  minDelayMs?: number;
  maxDelayMs?: number;
}

type HistoryEntry = [url: string, status: number | null];
type Sequenced = Record<string, unknown> & { seq: number };

export class FakePageState {
  url = "about:blank";
  title: string | null = null;
  html: string | null = null;
  status: number | null = null;
  navigationCount = 0;
  readonly queued: HistoryEntry[] = [];
  readonly frames: FrameInfo[] = [];
  readonly frameHtml = new Map<string, string>();
  readonly events: Sequenced[] = [];
  readonly dialogs: Sequenced[] = [];
  dialogPolicy: DialogPolicyArgs = { action: "dismiss" };
  readonly held = new FakeHeldInput();
  #history: HistoryEntry[] = [];
  #historyIndex = -1;

  tools(): Record<string, Handler> {
    const instant = Object.fromEntries(INSTANT_INPUT_TOOLS.map((tool): [string, Handler] => [tool, () => ({ ok: true })]));
    return {
      load_state: () => this.#loadState(),
      wait_for_load_state: (args) => this.#waitForLoadState(args),
      wait_for_url: (args) => this.#waitForUrl(args),
      page_content: (args) => this.#content(args),
      list_frames: () => ({ frames: [this.#mainFrame(), ...this.frames] }),
      frame_events: (args) => after(this.events, "events", args),
      set_dialog_policy: (args) => this.#setDialogPolicy(args),
      read_dialogs: (args) => after(this.dialogs, "dialogs", args),
      go_back: () => this.#goHistory(-1),
      go_forward: () => this.#goHistory(1),
      reload: () => this.#goHistory(0),
      ...instant,
      ...this.held.tools(),
    };
  }

  commit(url: string, status: number | null): void {
    this.#history.splice(this.#historyIndex + 1);
    this.#history.push([url, status]);
    this.#historyIndex = this.#history.length - 1;
    this.#load(url, status);
  }

  event(kind: FrameEventKind, frameId: string, url: string): void {
    this.events.push({ seq: this.events.length + 1, kind, frameId, isMainFrame: frameId === MAIN_FRAME, url, timestamp: Date.now() });
  }

  addDialog(record: Record<string, unknown> & { type: string }): void {
    const action = this.dialogPolicy.action;
    let outcome = action === "accept" ? "accepted" : action === "dismiss" ? "dismissed" : "pending";
    // dismiss accepts a beforeunload, so a leave-page warning never cancels a navigation.
    if (action === "dismiss" && record.type === "beforeunload") outcome = "accepted";
    this.dialogs.push({ ...record, seq: this.dialogs.length + 1, action, outcome, openedAt: Date.now() });
  }

  #load(url: string, status: number | null): void {
    this.url = url;
    this.status = status;
    this.navigationCount += 1;
    for (const kind of ["navigationStarted", "committed", "domContentLoaded", "load"] as const) this.event(kind, MAIN_FRAME, url);
  }

  #loadState(): LoadState {
    const state: LoadState = { navigationCount: this.navigationCount, url: this.url, phase: "load", idle: true };
    if (this.status !== null) state.status = this.status;
    return state;
  }

  #nextNavigation(waitingFor: string, timeoutMs: unknown): void {
    const next = this.queued.shift();
    if (next === undefined) throw new TimeoutError("timeout", `no navigation to ${waitingFor} within ${timeoutMs} ms`, 408);
    this.commit(...next);
  }

  #waitForLoadState(args: ToolArgs): LoadState {
    const wanted = Number(args.minNavigationCount ?? 0);
    while (this.navigationCount < wanted) this.#nextNavigation(`count ${wanted}`, args.timeoutMs);
    return this.#loadState();
  }

  #waitForUrl(args: ToolArgs): { url: string } {
    const glob = String(args.url);
    while (!globMatches(glob, this.url)) this.#nextNavigation(glob, args.timeoutMs);
    return { url: this.url };
  }

  #content(args: ToolArgs): { url: string; html: string } | null {
    const frameId = String(args.frameId ?? MAIN_FRAME);
    const html = frameId === MAIN_FRAME ? this.html : this.frameHtml.get(frameId);
    if (html === null || html === undefined) return null;
    const url = frameId === MAIN_FRAME ? this.url : (this.frames.find((frame) => frame.frameId === frameId)?.url ?? "");
    return { url, html };
  }

  #mainFrame(): FrameInfo {
    return { frameId: MAIN_FRAME, url: this.url, name: "", origin: originOf(this.url), isOOPIF: false, visible: true, loadState: "load" };
  }

  /** step -1 goes back, 1 goes forward, 0 reloads the current entry. */
  #goHistory(step: number): { url: string } {
    const index = this.#historyIndex + step;
    if (step !== 0 && !(index >= 0 && index < this.#history.length)) {
      throw new NoHistory("no_history", `the tab has no ${step < 0 ? "back" : "forward"} history entry`, 422);
    }
    const entry = this.#history[index];
    if (entry === undefined) {
      this.#load(this.url, this.status);
    } else {
      this.#historyIndex = index;
      this.#load(...entry);
    }
    return { url: this.url };
  }

  #setDialogPolicy(args: ToolArgs): { ok: true } {
    this.dialogPolicy = { ...args } as unknown as DialogPolicyArgs;
    return { ok: true };
  }
}

function after(entries: Sequenced[], key: string, args: ToolArgs): Record<string, unknown> {
  const since = Number(args.since ?? 0);
  const found = entries.filter((entry) => entry.seq > since).slice(0, Number(args.limit ?? CURSOR_PAGE));
  return { [key]: found, cursor: found.at(-1)?.seq ?? since, truncated: false };
}

export function originOf(url: string): string {
  const parsed = URL.parse(url);
  return parsed !== null && parsed.host !== "" ? `${parsed.protocol}//${parsed.host}` : "null";
}
