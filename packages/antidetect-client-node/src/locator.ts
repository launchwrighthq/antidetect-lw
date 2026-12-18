// Locator: a lazy selector in the page or in one frame, resolved on each call (browser-client spec
// 2.4, D4). Each member runs one locator_* tool of contracts/src/mcpLocatorTools.ts. The core
// resolves the selector in an isolated world and acts with a human gesture at the element box.

import { badResult, field, withoutNone, type ToolArgs, type ToolDriver } from "./driver.ts";
import { EvaluateError, TimeoutError } from "./errors.ts";
import { modifierList, type Point } from "./input_devices.ts";
import type { Box, KeyModifier, LocatorQueryResult, PointerButton } from "./types/results.ts";
import type { FileInput } from "./uploads.ts";
import { decodeBase64, isRecord } from "./values.ts";

const LOCATOR_TIMEOUT_MS = 30000;
const CHOOSER_TIMEOUT_MS = 5000;

export type WaitState = "attached" | "detached" | "visible" | "hidden";

export interface TimeoutOptions {
  timeoutMs?: number;
}

export interface ClickOptions extends TimeoutOptions {
  position?: Point;
  button?: PointerButton;
  modifiers?: readonly KeyModifier[];
}

export interface LocatorFilter {
  index?: number;
  hasText?: string;
  has?: string;
}

export class Locator {
  readonly selector: string;
  readonly frameId: string | null;
  readonly index: number | null;
  readonly hasText: string | null;
  readonly has: string | null;
  readonly #driver: ToolDriver;

  constructor(driver: ToolDriver, selector: string, frameId: string | null = null, filter: LocatorFilter = {}) {
    if (!selector) throw new TypeError("the selector is empty");
    this.selector = selector;
    this.frameId = frameId;
    this.index = filter.index ?? null;
    this.hasText = filter.hasText ?? null;
    this.has = filter.has ?? null;
    this.#driver = driver;
  }

  nth(index: number): Locator {
    if (this.index !== null) throw new TypeError(`${this} already picks match ${this.index}`);
    return this.#copy({ index });
  }

  get first(): Locator {
    return this.nth(0);
  }

  get last(): Locator {
    return this.nth(-1);
  }

  filter(options: { hasText?: string; has?: Locator | string } = {}): Locator {
    if (this.index !== null) throw new TypeError(`filter ${this} before nth, first or last`);
    if ((options.hasText !== undefined && this.hasText !== null) || (options.has !== undefined && this.has !== null)) {
      throw new TypeError(`${this} already has this filter; the contract takes one of each`);
    }
    const has = options.has === undefined ? this.has : this.#hasSelector(options.has);
    return this.#copy({ hasText: options.hasText ?? this.hasText ?? undefined, has: has ?? undefined });
  }

  async count(): Promise<number> {
    return (await this.#query()).count;
  }

  async isVisible(): Promise<boolean> {
    const result = await this.#query();
    return this.#matched(result) && Boolean(result.visible);
  }

  async isChecked(options: TimeoutOptions = {}): Promise<boolean> {
    return Boolean((await this.#queryMatch(timeout(options))).checked);
  }

  async boundingBox(): Promise<Box | null> {
    const result = await this.#query();
    return this.#matched(result) ? (result.box ?? null) : null;
  }

  async text(options: TimeoutOptions = {}): Promise<string> {
    return field<string>(await this.#queryMatch(timeout(options)), "text", "locator_query");
  }

  async innerText(options: TimeoutOptions = {}): Promise<string> {
    return field<string>(await this.#queryMatch(timeout(options)), "innerText", "locator_query");
  }

  async inputValue(options: TimeoutOptions = {}): Promise<string | null> {
    return (await this.#queryMatch(timeout(options))).value ?? null;
  }

  async getAttribute(name: string, options: TimeoutOptions = {}): Promise<string | null> {
    return field<string | null>(await this.#queryMatch(timeout(options), name), "attribute", "locator_query");
  }

  /** Call fn, a function expression (el, arg) => ..., with the element in the isolated world, and return its JSON value. */
  async evaluate(fn: string, arg?: unknown, options: TimeoutOptions = {}): Promise<unknown> {
    const result = await this.#act("locator_evaluate", withoutNone({ script: fn, arg }), timeout(options));
    if (!isRecord(result) || typeof result.ok !== "boolean") throw badResult("locator_evaluate", result);
    if (!result.ok) throw new EvaluateError("evaluate_error", String(result.error || "fn threw"), null);
    return result.json;
  }

  async waitFor(options: TimeoutOptions & { state?: WaitState } = {}): Promise<void> {
    await this.#act("locator_wait_for", { state: options.state ?? "visible" }, timeout(options));
  }

  async click(options: ClickOptions = {}): Promise<void> {
    const args = { position: options.position, button: options.button ?? "left", modifiers: modifierList(options.modifiers) };
    await this.#act("locator_click", withoutNone(args), timeout(options));
  }

  async doubleClick(options: Omit<ClickOptions, "button"> = {}): Promise<void> {
    const args = { position: options.position, modifiers: modifierList(options.modifiers) };
    await this.#act("locator_dblclick", withoutNone(args), timeout(options));
  }

  /** Wait as click does, then press inside the box and hold still for durationMs (1 ms or more, not clamped). */
  async hold(durationMs: number, options: TimeoutOptions & { position?: Point } = {}): Promise<void> {
    await this.#act("locator_hold", withoutNone({ durationMs, position: options.position }), timeout(options), durationMs);
  }

  async hover(options: TimeoutOptions & { position?: Point } = {}): Promise<void> {
    await this.#act("locator_hover", withoutNone({ position: options.position }), timeout(options));
  }

  async fill(text: string, options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_fill", { text }, timeout(options));
  }

  async type(text: string, options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_type", { text }, timeout(options));
  }

  /** key is one key or a chord such as "Control+a", as in keyboard.press. */
  async press(key: string, options: TimeoutOptions & { modifiers?: readonly KeyModifier[] } = {}): Promise<void> {
    await this.#act("locator_press", withoutNone({ key, modifiers: modifierList(options.modifiers) }), timeout(options));
  }

  async focus(options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_focus", {}, timeout(options));
  }

  async blur(options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_blur", {}, timeout(options));
  }

  async check(options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_check", {}, timeout(options));
  }

  async uncheck(options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_uncheck", {}, timeout(options));
  }

  async selectOption(options: TimeoutOptions & { value?: string; label?: string }): Promise<void> {
    if ((options.value === undefined) === (options.label === undefined)) {
      throw new TypeError("selectOption takes value or label, exactly one");
    }
    await this.#act("locator_select_option", withoutNone({ value: options.value, label: options.label }), timeout(options));
  }

  /** Answer the chooser this element opens with paths or { name, data } files (python-client spec D12). */
  async setInputFiles(files: readonly FileInput[], options: TimeoutOptions & { chooserTimeoutMs?: number } = {}): Promise<void> {
    const chooserTimeoutMs = options.chooserTimeoutMs ?? CHOOSER_TIMEOUT_MS;
    const args = { paths: await this.#driver._uploadPaths(files), chooserTimeoutMs };
    await this.#act("locator_set_input_files", args, timeout(options), chooserTimeoutMs);
  }

  async dragTo(target: Locator, options: TimeoutOptions & { modifiers?: readonly KeyModifier[] } = {}): Promise<void> {
    if (target.has !== null) throw new TypeError("a drag target takes no has filter in the contract");
    if (target.frameId === null && this.frameId !== null) {
      throw new TypeError("a drag target in the main frame needs a source in the main frame");
    }
    const args = {
      targetSelector: target.selector,
      targetFrameId: target.frameId,
      targetNth: target.index,
      targetHasText: target.hasText,
      modifiers: modifierList(options.modifiers),
    };
    await this.#act("locator_drag_to", withoutNone(args), timeout(options));
  }

  async dragBy(dx: number, dy: number, options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_drag_to", { deltaX: dx, deltaY: dy }, timeout(options));
  }

  async screenshot(options: TimeoutOptions = {}): Promise<Buffer> {
    const result = await this.#act("locator_screenshot", {}, timeout(options));
    return decodeBase64(field(result, "pngBase64", "locator_screenshot"), "locator_screenshot");
  }

  async scrollIntoView(options: TimeoutOptions = {}): Promise<void> {
    await this.#act("locator_scroll_into_view", {}, timeout(options));
  }

  toString(): string {
    const parts = [JSON.stringify(this.selector)];
    const named: Array<[string, unknown]> = [["frameId", this.frameId], ["index", this.index], ["hasText", this.hasText], ["has", this.has]];
    for (const [name, value] of named) if (value !== null) parts.push(`${name}=${JSON.stringify(value)}`);
    return `Locator(${parts.join(", ")})`;
  }

  #copy(changes: LocatorFilter): Locator {
    const filter = { index: this.index ?? undefined, hasText: this.hasText ?? undefined, has: this.has ?? undefined, ...changes };
    return new Locator(this.#driver, this.selector, this.frameId, filter);
  }

  #hasSelector(has: Locator | string): string {
    if (typeof has === "string") return has;
    if (has.frameId !== this.frameId || has.index !== null || has.hasText || has.has) {
      throw new TypeError(`the has filter takes a bare selector of this frame, not ${has}`);
    }
    return has.selector;
  }

  #matchArgs(): ToolArgs {
    return withoutNone({ selector: this.selector, frameId: this.frameId, nth: this.index, hasText: this.hasText, has: this.has });
  }

  async #act(tool: string, args: ToolArgs, timeoutMs: number, extraWaitMs = 0): Promise<unknown> {
    return this.#driver._tool(tool, { ...this.#matchArgs(), ...args, timeoutMs }, timeoutMs + extraWaitMs);
  }

  async #query(attribute?: string): Promise<LocatorQueryResult> {
    const result = await this.#driver._tool("locator_query", { ...this.#matchArgs(), ...withoutNone({ attribute }) });
    if (!isRecord(result) || !Number.isInteger(result.count)) throw badResult("locator_query", result);
    return result as unknown as LocatorQueryResult;
  }

  #matched(result: LocatorQueryResult): boolean {
    const index = this.index ?? 0;
    return result.count > (index >= 0 ? index : -index - 1);
  }

  /** Read the match at once, or wait for it to attach first, as an action does. */
  async #queryMatch(timeoutMs: number, attribute?: string): Promise<LocatorQueryResult> {
    const first = await this.#query(attribute);
    if (this.#matched(first)) return first;
    await this.waitFor({ state: "attached", timeoutMs });
    const again = await this.#query(attribute);
    if (!this.#matched(again)) throw new TimeoutError("timeout", `${this} detached again after it attached`, null);
    return again;
  }
}

function timeout(options: TimeoutOptions): number {
  return options.timeoutMs ?? LOCATOR_TIMEOUT_MS;
}
