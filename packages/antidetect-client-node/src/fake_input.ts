// The buttons and keys that mouse_down and keyboard_down hold on a fake tab (input gaps 2.8, 2.9).
// The fake keeps the held set and throws the engine's errors. It does not release held input on a
// navigation or after 300 s.

import type { ToolArgs } from "./driver.ts";
import { ButtonHeld, ButtonNotHeld, KeyHeld, KeyNotHeld } from "./errors.ts";
import type { Handler } from "./fake_answers.ts";

export class FakeHeldInput {
  readonly buttons = new Set<string>();
  readonly keys = new Set<string>();

  tools(): Record<string, Handler> {
    return {
      mouse_down: (args) => this.#mouseDown(args),
      mouse_up: (args) => this.#mouseUp(args),
      keyboard_down: (args) => this.#keyboardDown(args),
      keyboard_up: (args) => this.#keyboardUp(args),
    };
  }

  #mouseDown(args: ToolArgs): object {
    const button = String(args.button ?? "left");
    if (this.buttons.has(button)) throw new ButtonHeld("button_held", `the ${button} button is held already`, 422);
    this.buttons.add(button);
    return { ok: true };
  }

  #mouseUp(args: ToolArgs): object {
    const button = String(args.button ?? "left");
    if (!this.buttons.has(button)) throw new ButtonNotHeld("button_not_held", `the ${button} button is not held`, 422);
    this.buttons.delete(button);
    return { ok: true };
  }

  #keyboardDown(args: ToolArgs): object {
    const key = String(args.key);
    if (this.keys.has(key)) throw new KeyHeld("key_held", `the key ${JSON.stringify(key)} is held already`, 422);
    this.keys.add(key);
    return { ok: true };
  }

  #keyboardUp(args: ToolArgs): object {
    const key = String(args.key);
    if (!this.keys.has(key)) throw new KeyNotHeld("key_not_held", `the key ${JSON.stringify(key)} is not held`, 422);
    this.keys.delete(key);
    return { ok: true };
  }
}
