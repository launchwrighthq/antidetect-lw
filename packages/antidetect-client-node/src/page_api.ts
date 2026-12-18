// The 0.1.0 page members of Session and Tab, written over one tool call (python-client spec 2.6,
// D1). Session sends the id of its pinned tab, Tab its own id.

import { setTimeout as sleep } from "node:timers/promises";
import { badResult, evaluateValue, field, withoutNone } from "./driver.ts";
import { AntidetectError } from "./errors.ts";
import { frameIdOf, type EvaluateOptions, type FrameOptions } from "./frame.ts";
import { PageMembers, type TimeoutOptions, type WaitOptions } from "./page.ts";
import * as pageScripts from "./page_scripts.ts";
import { NavigationResult } from "./results.ts";
import type { Box, ConsoleMessage, NetworkRequest, PointerButton, Snapshot } from "./types/results.ts";
import type { FileInput } from "./uploads.ts";
import { decodeBase64 } from "./values.ts";

export interface ScreenshotOptions extends FrameOptions {
  ref?: string;
  clip?: Box;
}

export interface WaitForOptions extends TimeoutOptions {
  text?: string;
  ref?: string;
  networkIdle?: boolean;
}

export abstract class PageApi<TTab extends { id: string }> extends PageMembers<TTab> {
  /** Load url and wait for the load state. A net error throws NavigationFailed. */
  async navigate(url: string, options: WaitOptions = {}): Promise<NavigationResult> {
    const result = await this._tool("navigate", { url, waitUntil: options.wait ?? "load" });
    field(result, "url", "navigate");
    return NavigationResult.fromJson(result as { url: string; status?: number });
  }

  async snapshot(): Promise<Snapshot> {
    return (await this._tool("snapshot", {})) as Snapshot;
  }

  /** The viewport PNG, clipped to the ref, to clip, to the frame box, or to clip in it. */
  async screenshot(options: ScreenshotOptions = {}): Promise<Buffer> {
    const args = withoutNone({ ref: options.ref, clip: options.clip, frameId: frameIdOf(options.frame) });
    return decodeBase64(field(await this._tool("screenshot", args), "pngBase64", "screenshot"), "screenshot");
  }

  async click(ref: string): Promise<void> {
    await this._tool("click", { ref });
  }

  async doubleClick(ref: string): Promise<void> {
    await this._tool("double_click", { ref });
  }

  async hover(ref: string): Promise<void> {
    await this._tool("hover", { ref });
  }

  async type(ref: string, text: string): Promise<void> {
    await this._tool("type", { ref, text });
  }

  async pressKey(ref: string, key: string): Promise<void> {
    await this._tool("press_key", { ref, key });
  }

  async scroll(deltaX: number, deltaY: number, options: { ref?: string } = {}): Promise<void> {
    await this._tool("scroll", withoutNone({ deltaX, deltaY, ref: options.ref }));
  }

  async mouseMove(x: number, y: number): Promise<void> {
    await this._tool("mouse_move", { x, y });
  }

  async clickAt(x: number, y: number, options: { button?: PointerButton } = {}): Promise<void> {
    await this._tool("click_at", { x, y, button: options.button ?? "left" });
  }

  async waitFor(options: WaitForOptions = {}): Promise<void> {
    const timeoutMs = options.timeoutMs ?? 5000;
    const args = { ...withoutNone({ text: options.text, ref: options.ref }), networkIdle: options.networkIdle ?? false, timeoutMs };
    await this._tool("wait_for", args, timeoutMs);
  }

  /** Run script and return its JSON value. With arg, script is a function expression called with arg as JSON. A Promise resolves first. */
  async evaluate(script: string, arg?: unknown, options: EvaluateOptions = {}): Promise<unknown> {
    const args = withoutNone({ script: pageScripts.withArg(script, arg), world: options.world ?? "isolated", frameId: frameIdOf(options.frame) });
    return evaluateValue("evaluate", await this._tool("evaluate", args));
  }

  async inputValue(selector: string): Promise<string | null> {
    const value = await this.evaluate(pageScripts.inputValueScript(selector));
    if (value !== null && value !== undefined && typeof value !== "string") throw badResult("input_value", value);
    return value ?? null;
  }

  async count(selector: string): Promise<number> {
    const value = await this.evaluate(pageScripts.countScript(selector));
    if (!Number.isInteger(value)) throw badResult("count", value);
    return value as number;
  }

  async innerText(options: { selector?: string } = {}): Promise<string> {
    const selector = options.selector ?? "body";
    const value = await this.evaluate(pageScripts.innerTextScript(selector));
    if (value === null || value === undefined) throw new AntidetectError("no_such_element", `no element matches ${JSON.stringify(selector)}`, null);
    if (typeof value !== "string") throw badResult("inner_text", value);
    return value;
  }

  /** paths holds file paths or { name, data } files (python-client spec D12). */
  async setInputFiles(ref: string, paths: readonly FileInput[], options: TimeoutOptions = {}): Promise<void> {
    const timeoutMs = options.timeoutMs ?? 5000;
    await this._tool("set_input_files", { ref, paths: await this._uploadPaths(paths), timeoutMs }, timeoutMs);
  }

  async dropFiles(ref: string, paths: readonly string[]): Promise<void> {
    await this._tool("drop_files", { ref, paths: [...paths] });
  }

  async readConsole(): Promise<ConsoleMessage[]> {
    return field<ConsoleMessage[]>(await this._tool("read_console", {}), "messages", "read_console");
  }

  async readNetwork(): Promise<NetworkRequest[]> {
    return field<NetworkRequest[]>(await this._tool("read_network", {}), "requests", "read_network");
  }

  async sleep(ms: number): Promise<void> {
    await sleep(ms);
  }
}
