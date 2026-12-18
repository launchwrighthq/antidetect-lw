// Scripted elements and the locator_* tools of a fake page (browser-client spec 2.4, 2.8). An
// element answers a locator whose selector and frame equal its own, exactly as the selector string
// reads, after the hasText and has filters. count copies of it match. An action on no match, or on
// a hidden match, throws TimeoutError at once: the fake has no clock. set_input_files takes a
// hidden match with a labelBox, as the engine clicks the label of a hidden file input.

import type { ToolArgs } from "./driver.ts";
import { AntidetectError, TimeoutError } from "./errors.ts";
import type { Handler } from "./fake_answers.ts";
import type { Box, LocatorQueryResult } from "./types/results.ts";

// A 1x1 PNG, the default answer of locator_screenshot.
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const ATTACHED_ONLY = new Set(["locator_focus", "locator_blur", "locator_scroll_into_view", "locator_evaluate"]);
const PLAIN_ACTIONS = [
  "locator_click", "locator_dblclick", "locator_hover", "locator_press", "locator_focus", "locator_blur",
  "locator_drag_to", "locator_scroll_into_view", "locator_hold",
];

/** The scripted fields of an element. Every field has a default. */
export interface ElementFields {
  count?: number;
  text?: string;
  innerText?: string | null;
  value?: string | null;
  attributes?: Record<string, string>;
  visible?: boolean;
  checked?: boolean | null;
  box?: Box | null;
  /** [value, label] pairs of a select element. */
  options?: Array<[value: string, label: string]> | null;
  /** The JSON value that locator_evaluate returns. */
  evaluate?: unknown;
  /** Selectors of descendants, for the has filter. */
  has?: readonly string[];
  screenshot?: Uint8Array;
  /** The box of a visible label of the element, or null. */
  labelBox?: Box | null;
}

export class FakeElement {
  readonly selector: string;
  readonly frameId: string | null;
  count: number;
  text: string;
  innerText: string | null;
  value: string | null;
  attributes: Record<string, string>;
  visible: boolean;
  checked: boolean | null;
  box: Box | null;
  options: Array<[value: string, label: string]> | null;
  evaluate: unknown;
  has: readonly string[];
  screenshot: Uint8Array;
  files: string[] = [];
  labelBox: Box | null;

  constructor(selector: string, frameId: string | null, fields: ElementFields = {}) {
    this.selector = selector;
    this.frameId = frameId;
    this.count = fields.count ?? 1;
    this.text = fields.text ?? "";
    this.innerText = fields.innerText ?? null;
    this.value = fields.value ?? null;
    this.attributes = { ...fields.attributes };
    this.visible = fields.visible ?? true;
    this.checked = fields.checked ?? null;
    this.box = fields.box === undefined ? { x: 0, y: 0, width: 100, height: 20 } : fields.box;
    this.options = fields.options ?? null;
    this.evaluate = fields.evaluate ?? null;
    this.has = fields.has ?? [];
    this.screenshot = fields.screenshot ?? PNG_1X1;
    this.labelBox = fields.labelBox ?? null;
  }
}

export class FakeLocators {
  readonly elements: FakeElement[] = [];

  tools(): Record<string, Handler> {
    const actions = Object.fromEntries(PLAIN_ACTIONS.map((tool): [string, Handler] => [tool, (args) => this.#act(args, tool)]));
    return {
      ...actions,
      locator_query: (args) => this.#query(args),
      locator_wait_for: (args) => this.#waitFor(args),
      locator_fill: (args) => this.#act(args, "locator_fill", (element) => (element.value = String(args.text))),
      locator_type: (args) => this.#act(args, "locator_type", (element) => (element.value = (element.value ?? "") + String(args.text))),
      locator_check: (args) => this.#setChecked(args, true),
      locator_uncheck: (args) => this.#setChecked(args, false),
      locator_select_option: (args) => this.#selectOption(args),
      locator_set_input_files: (args) => this.#setInputFiles(args),
      locator_screenshot: (args) => ({ pngBase64: Buffer.from(this.#target(args, "locator_screenshot")[0].screenshot).toString("base64") }),
      locator_evaluate: (args) => ({ ok: true, json: this.#target(args, "locator_evaluate")[0].evaluate }),
    };
  }

  matches(args: ToolArgs): FakeElement[] {
    const hasText = typeof args.hasText === "string" ? args.hasText.toLowerCase() : null;
    const has = typeof args.has === "string" ? args.has : null;
    return this.elements.flatMap((element) => {
      if (element.selector !== args.selector || element.frameId !== (args.frameId ?? null)) return [];
      if (hasText !== null && !element.text.toLowerCase().includes(hasText)) return [];
      if (has !== null && !element.has.includes(has)) return [];
      return Array<FakeElement>(element.count).fill(element);
    });
  }

  #nth(args: ToolArgs): [FakeElement | null, number] {
    const found = this.matches(args);
    const index = Number(args.nth ?? 0);
    return [index >= -found.length && index < found.length ? (found.at(index) ?? null) : null, found.length];
  }

  #query(args: ToolArgs): LocatorQueryResult {
    const [element, count] = this.#nth(args);
    if (element === null) return { count };
    const result: LocatorQueryResult = { count, visible: element.visible, text: element.text, innerText: element.innerText ?? element.text };
    if (element.checked !== null) result.checked = element.checked;
    if (element.box !== null && element.visible) result.box = element.box;
    if (element.value !== null) result.value = element.value;
    if (typeof args.attribute === "string") result.attribute = element.attributes[args.attribute] ?? null;
    return result;
  }

  #waitFor(args: ToolArgs): { ok: true; count: number } {
    const [element, count] = this.#nth(args);
    const visible = element !== null && element.visible;
    const state = String(args.state ?? "visible");
    const reached: Record<string, boolean> = { attached: element !== null, detached: element === null, visible, hidden: !visible };
    if (!reached[state]) throw timeout(args, `reach state ${state}`);
    return { ok: true, count };
  }

  #target(args: ToolArgs, tool: string): [FakeElement, number] {
    const [element, count] = this.#nth(args);
    if (element === null) throw timeout(args, "match");
    if (!ATTACHED_ONLY.has(tool) && !element.visible) throw timeout(args, "become visible");
    return [element, count];
  }

  #act(args: ToolArgs, tool: string, change?: (element: FakeElement) => void): { ok: true; count: number } {
    const [element, count] = this.#target(args, tool);
    change?.(element);
    return { ok: true, count };
  }

  #setChecked(args: ToolArgs, wanted: boolean): { ok: true; count: number } {
    const [element] = this.#nth(args);
    if (element !== null && element.checked === null) {
      throw new AntidetectError("invalid_argument", `${JSON.stringify(args.selector)} is not a checkbox, a radio or an aria-checked element`, 400);
    }
    return this.#act(args, "locator_check", (target) => (target.checked = wanted));
  }

  #selectOption(args: ToolArgs): { ok: true; count: number } {
    const [element] = this.#target(args, "locator_select_option");
    const option = (element.options ?? []).find(([value, label]) => value === args.value || label === args.label);
    if (option === undefined) {
      throw timeout(args, `offer option value=${JSON.stringify(args.value ?? null)} label=${JSON.stringify(args.label ?? null)}`);
    }
    return this.#act(args, "locator_select_option", (target) => (target.value = option[0]));
  }

  #setInputFiles(args: ToolArgs): { ok: true; count: number } {
    const [element, count] = this.#nth(args);
    if (element === null) throw timeout(args, "match");
    if (!(element.visible && element.box !== null) && element.labelBox === null) {
      throw new AntidetectError(
        "invalid_argument",
        `${JSON.stringify(args.selector)} has no visible box and no visible label to click; pass the locator of the visible control that opens the file chooser`,
        400,
      );
    }
    element.files = (args.paths as unknown[]).map(String);
    return { ok: true, count };
  }
}

function timeout(args: ToolArgs, what: string): AntidetectError {
  const where = args.frameId ? ` in frame ${String(args.frameId)}` : "";
  return new TimeoutError("timeout", `no element ${JSON.stringify(args.selector)}${where} did ${what} in time`, 408);
}
