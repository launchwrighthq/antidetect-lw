// The scripting helpers of FakeSession and FakeTab: they put state on one tab's page for the tools
// of fake_page, fake_locators, fake_network and fake_captchas to read (python-client spec 2.7,
// browser-client spec 2.8).

import { coveredIds, scriptedCovering } from "./fake_captchas.ts";
import { FakeElement, type ElementFields } from "./fake_locators.ts";
import { bodyBytes, FakeExchange, headerPairs, type BodyInput, type Headers } from "./fake_network.ts";
import { MAIN_FRAME, originOf, type DialogPolicyArgs } from "./fake_page.ts";
import { FakePageApi } from "./fake_page_api.ts";
import type { FakeTab } from "./fake_tab.ts";
import { frameIdOf, type Frame, type FrameOptions } from "./frame.ts";
import type { Box, DialogType, FrameInfo, SolverEntryRef, SolverId, SolverKind } from "./types/results.ts";

/** The page that page() scripts. title and html reset to null when not given; url stays. */
export interface PageScript {
  text?: string | null;
  inputs?: Record<string, string | null>;
  url?: string;
  title?: string | null;
  html?: string | null;
}

export interface FrameScript {
  name?: string;
  frameId?: string;
  parentId?: string;
  box?: Box;
  visible?: boolean;
  isOopif?: boolean;
  html?: string;
}

/** One finished request. frame null gives a request with no frame. */
export interface ResponseScript {
  status?: number;
  body?: BodyInput;
  headers?: Headers;
  method?: string;
  requestHeaders?: Headers;
  requestBody?: BodyInput;
  rawRequestHeaders?: Headers;
  rawResponseHeaders?: Headers;
  frame?: Frame | string | null;
  resourceType?: string;
  netError?: string;
}

export interface CaptchaScript extends FrameOptions {
  host?: string;
  siteKey?: string;
  coveredBy?: readonly SolverId[];
  /** The usable chain entries. Without it, each coveredBy id gets its default mode. */
  covering?: readonly SolverEntryRef[];
}

export interface DialogScript {
  type?: DialogType;
  defaultPrompt?: string;
  frame?: Frame | string | null;
}

export abstract class FakeScriptedPage extends FakePageApi {
  /** Script innerText of body, inputValue, count, and the url, title() and content(). */
  page(script: PageScript = {}): void {
    const page = this._page;
    page.text = script.text ?? null;
    page.inputs = new Map(Object.entries(script.inputs ?? {}));
    if (script.url !== undefined) page.state.url = script.url;
    page.state.title = script.title ?? null;
    page.state.html = script.html ?? null;
  }

  /** Script an element for locators. */
  addElement(selector: string, options: ElementFields & FrameOptions = {}): FakeElement {
    const { frame, ...fields } = options;
    const element = new FakeElement(selector, frameIdOf(frame) ?? null, fields);
    this._page.locators.elements.push(element);
    return element;
  }

  /** Add a frame below the main frame, an out-of-process one by default, and return its id. */
  addFrame(url: string, script: FrameScript = {}): string {
    const state = this._page.state;
    const frameId = script.frameId ?? `f${state.frames.length + 2}`;
    const info: FrameInfo = {
      frameId,
      parentFrameId: script.parentId ?? MAIN_FRAME,
      url,
      name: script.name ?? "",
      origin: originOf(url),
      isOOPIF: script.isOopif ?? true,
      visible: script.visible ?? true,
      loadState: "load",
    };
    if (script.box !== undefined) info.box = script.box;
    state.frames.push(info);
    if (script.html !== undefined) state.frameHtml.set(frameId, script.html);
    state.event("attached", frameId, url);
    state.event("committed", frameId, url);
    return frameId;
  }

  /** Script one finished request. An object or an array body is sent as JSON. */
  addResponse(url: string, script: ResponseScript = {}): FakeExchange {
    const headers = headerPairs(script.headers);
    const isJson = typeof script.body === "object" && !(script.body instanceof Uint8Array);
    if (isJson && !headers.some(([name]) => name.toLowerCase() === "content-type")) headers.push(["content-type", "application/json"]);
    const exchange = new FakeExchange({
      url,
      method: script.method ?? "GET",
      status: script.status ?? 200,
      body: bodyBytes(script.body ?? ""),
      headers,
      requestHeaders: headerPairs(script.requestHeaders),
      requestBody: script.requestBody === undefined ? null : bodyBytes(script.requestBody),
      rawRequestHeaders: script.rawRequestHeaders === undefined ? null : headerPairs(script.rawRequestHeaders),
      rawResponseHeaders: script.rawResponseHeaders === undefined ? null : headerPairs(script.rawResponseHeaders),
      frameId: frameOrMain(script.frame),
      resourceType: script.resourceType ?? "fetch",
      netError: script.netError ?? null,
    });
    this._page.network.exchanges.push(exchange);
    return exchange;
  }

  /** Put a challenge on the page for captchaState and solveCaptcha. */
  addCaptcha(kind: SolverKind, script: CaptchaScript = {}): void {
    this._page.captchas.challenges.push({
      kind,
      frameId: frameIdOf(script.frame) ?? null,
      host: script.host ?? "example.com",
      siteKey: script.siteKey ?? null,
      coveredBy: [...(script.coveredBy ?? (script.covering ? coveredIds(script.covering) : ["builtin"]))],
      covering: scriptedCovering(script.coveredBy ?? ["builtin"], script.covering),
    });
  }

  /** Queue a navigation that the next wait for one commits. */
  addNavigation(url: string, status: number | null = 200): void {
    this._page.state.queued.push([url, status]);
  }

  /** Record a dialog the page opened, answered by the current dialog policy. */
  addDialog(message: string, script: DialogScript = {}): void {
    const state = this._page.state;
    const record: Record<string, unknown> & { type: DialogType } = { type: script.type ?? "alert", message, url: state.url };
    if (script.defaultPrompt !== undefined) record.defaultPrompt = script.defaultPrompt;
    const frameId = frameOrMain(script.frame);
    if (frameId !== null) record.frameId = frameId;
    state.addDialog(record);
  }

  /**
   * Open url in a new tab, as a target=_blank link of this page does. The tab becomes the active
   * tab of this page's window and the default tab.
   */
  openPopup(url: string): FakeTab {
    const session = this._fakeSession();
    const popup = session._tabSet.openPopup(this._page);
    popup.state.commit(url, 200);
    return session._tabFor(session._tabSet.info(popup.tabId));
  }

  /** The set_dialog_policy arguments that the tab holds now. */
  get dialogPolicy(): DialogPolicyArgs {
    return this._page.state.dialogPolicy;
  }
}

function frameOrMain(frame: Frame | string | null | undefined): string | null {
  if (frame === null) return null;
  return frameIdOf(frame) ?? MAIN_FRAME;
}
