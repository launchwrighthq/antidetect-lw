// session.keyboard, session.mouse and session.touch: input with no element target (browser-client
// spec 2.6). The 0.5.0 members follow docs/specs/2026-11-25-agent-input-gaps.md 2.2 to 2.10, 2.14.

import { withoutNone, type ToolArgs, type ToolDriver } from "./driver.ts";
import type { KeyModifier, PointerButton } from "./types/results.ts";

export interface Point {
  x: number;
  y: number;
}

export interface PointerHost extends ToolDriver {
  mouseMove(x: number, y: number): Promise<void>;
}

export interface ButtonOptions {
  button?: PointerButton;
  modifiers?: readonly KeyModifier[];
}

export interface DragOptions extends ButtonOptions {
  via?: readonly Point[];
}

export interface HeldButtonOptions {
  x?: number;
  y?: number;
  button?: PointerButton;
}

/** The modifiers argument of a tool. An empty list sends nothing. */
export function modifierList(modifiers: readonly KeyModifier[] | undefined): KeyModifier[] | undefined {
  return modifiers !== undefined && modifiers.length > 0 ? [...modifiers] : undefined;
}

/** Keys to the element that holds focus now. No click comes first. */
export class Keyboard {
  readonly #driver: ToolDriver;

  constructor(driver: ToolDriver) {
    this.#driver = driver;
  }

  /** key is one key or a chord such as "Control+a". A chord and modifiers together fail with invalid_argument. */
  async press(key: string, options: { modifiers?: readonly KeyModifier[] } = {}): Promise<void> {
    await this.#driver._tool("keyboard_press", withoutNone({ key, modifiers: modifierList(options.modifiers) }));
  }

  async type(text: string): Promise<void> {
    await this.#driver._tool("keyboard_type", { text });
  }

  /** Hold the key until up(key). A held modifier applies to every later gesture. */
  async down(key: string): Promise<void> {
    await this.#driver._tool("keyboard_down", { key });
  }

  async up(key: string): Promise<void> {
    await this.#driver._tool("keyboard_up", { key });
  }

  /** Commit text to the focused element as one IME text, with no key events. */
  async insertText(text: string): Promise<void> {
    await this.#driver._tool("keyboard_insert_text", { text });
  }
}

/** Viewport CSS pixels of the top-level page, on human paths. */
export class Mouse {
  readonly #host: PointerHost;

  constructor(host: PointerHost) {
    this.#host = host;
  }

  async move(x: number, y: number): Promise<void> {
    await this.#host.mouseMove(x, y);
  }

  async click(x: number, y: number, options: ButtonOptions = {}): Promise<void> {
    await this.#pointTool("click_at", x, y, options);
  }

  /** A double click at (x, y), or a double tap on a touch profile. */
  async dblclick(x: number, y: number, options: ButtonOptions = {}): Promise<void> {
    await this.#pointTool("double_click_at", x, y, options);
  }

  /**
   * One drag from (x1, y1) through each point of via, in order, to (x2, y2). The button stays
   * down for the whole path. The daemon takes up to 20 points in via.
   */
  async drag(x1: number, y1: number, x2: number, y2: number, options: DragOptions = {}): Promise<void> {
    const via = options.via !== undefined && options.via.length > 0 ? options.via.map(({ x, y }) => ({ x, y })) : undefined;
    const args = { fromX: x1, fromY: y1, toX: x2, toY: y2, button: options.button ?? "left", modifiers: modifierList(options.modifiers), via };
    await this.#host._tool("mouse_drag", withoutNone(args));
  }

  /** Press at (x, y), hold still for durationMs (1 ms or more, not clamped), then release. */
  async press(x: number, y: number, durationMs: number, options: { button?: PointerButton } = {}): Promise<void> {
    await this.#host._tool("mouse_press", { x, y, durationMs, button: options.button ?? "left" }, durationMs);
  }

  /** Press the button and keep it held across calls, at (x, y) when given. */
  async down(options: HeldButtonOptions = {}): Promise<void> {
    await this.#host._tool("mouse_down", heldButtonArgs(options));
  }

  /** Release a held button, after a move to (x, y) with the button held when given. */
  async up(options: HeldButtonOptions = {}): Promise<void> {
    await this.#host._tool("mouse_up", heldButtonArgs(options));
  }

  async #pointTool(tool: string, x: number, y: number, options: ButtonOptions): Promise<void> {
    await this.#host._tool(tool, withoutNone({ x, y, button: options.button ?? "left", modifiers: modifierList(options.modifiers) }));
  }
}

/** Two-finger gestures of a touch profile. Other profiles throw TouchUnavailable. */
export class Touch {
  readonly #driver: ToolDriver;

  constructor(driver: ToolDriver) {
    this.#driver = driver;
  }

  /** Two fingers on a line through (x, y) zoom the page by scale (0.2 to 5): 2 doubles visualViewport.scale. */
  async pinch(x: number, y: number, scale: number, options: { durationMs?: number } = {}): Promise<void> {
    await this.#driver._tool("touch_pinch", withoutNone({ x, y, scale, durationMs: options.durationMs }), options.durationMs);
  }

  /** Two fingers turn around (x, y), clockwise for positive degrees (-360 to 360). */
  async rotate(x: number, y: number, degrees: number, options: { durationMs?: number } = {}): Promise<void> {
    await this.#driver._tool("touch_rotate", withoutNone({ x, y, degrees, durationMs: options.durationMs }), options.durationMs);
  }
}

function heldButtonArgs(options: HeldButtonOptions): ToolArgs {
  if ((options.x === undefined) !== (options.y === undefined)) {
    throw new TypeError(`give x and y together, or neither; got x=${options.x} y=${options.y}`);
  }
  return withoutNone({ button: options.button ?? "left", x: options.x, y: options.y });
}
