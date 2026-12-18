// The scripted answers of the fakes (python-client spec 2.7). Several answers to one name play in
// order, and the last one repeats. An Error given as an answer is thrown. An answer name is the
// snake_case name of the Python client, which is the daemon tool name for a tool.

import { AssertionError } from "node:assert";
import type { ToolArgs } from "./driver.ts";

/** A page tool of the fake: it reads the tool arguments and gives the tool result. */
export type Handler = (args: ToolArgs) => unknown;

/** One recorded call: the snake_case name and its arguments. */
export type FakeCall = [name: string, args: ToolArgs];

const SNAKE_NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export class AnswerBook {
  readonly #queues = new Map<string, unknown[]>();

  add(name: string, value: unknown): void {
    const queue = this.#queues.get(name) ?? [];
    queue.push(value);
    this.#queues.set(name, queue);
  }

  has(name: string): boolean {
    return (this.#queues.get(name)?.length ?? 0) > 0;
  }

  /** The next answer to name. owner names the fake class in the error of a missing answer. */
  take(name: string, owner: string): unknown {
    const queue = this.#queues.get(name);
    if (queue === undefined || queue.length === 0) {
      throw new AssertionError({ message: `${owner}.${name} has no scripted answer` });
    }
    const value = queue.length > 1 ? queue.shift() : queue[0];
    if (value instanceof Error) throw value;
    return value;
  }
}

/** The camelCase method name of an answer name. A name that is not snake_case throws. */
export function methodName(owner: string, name: string): string {
  if (!SNAKE_NAME.test(name)) {
    throw new AssertionError({ message: `${owner} takes an answer by its snake_case name, as the Python client names it, not ${JSON.stringify(name)}` });
  }
  return name.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
}

/** Check that owner has the method or the tool of an answer name. */
export function checkAnswerName(owner: object, name: string, isTool: boolean): void {
  const ownerName = owner.constructor.name;
  const method = methodName(ownerName, name);
  if (isTool || typeof (owner as Record<string, unknown>)[method] === "function") return;
  throw new AssertionError({ message: `${ownerName} has no method ${name}` });
}
