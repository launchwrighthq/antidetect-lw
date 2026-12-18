// The waits behind expectResponse, expectNavigation and expectPopup (browser-client spec 2.3, D3).
// run(action) reads or arms first, so a fast answer is not lost, then runs the action, then waits
// and returns the value. When the action throws, the wait is dropped and the error goes up.

import { setTimeout as sleep } from "node:timers/promises";
import { AntidetectError, TimeoutError } from "./errors.ts";
import { field, withoutNone, type ToolDriver } from "./driver.ts";
import { Request, Response } from "./network.ts";
import { NavigationResult } from "./results.ts";
import type { CapturedRequest, LoadState, LoadWaitState } from "./types/results.ts";
import { decodeBase64 } from "./values.ts";

// The engine drops an armed wait with no outcome call expireMs after the arm (engine-ipc.md).
// The action runs between the arm and the outcome call, so it gets this much time on top of
// timeoutMs, up to the engine maximum.
const ACTION_MARGIN_MS = 120000;
const EXPIRE_MS_MAX = 600000;
const POPUP_POLL_MS = 100;

export type WaitAction = () => unknown;

export interface TabLister<TTab extends { id: string }> {
  tabs(): Promise<TTab[]>;
}

export abstract class Expectation<T> {
  readonly timeoutMs: number;
  #value: T | undefined;
  #done = false;

  constructor(timeoutMs: number) {
    this.timeoutMs = timeoutMs;
  }

  /** The value of the last run that ended without an error. */
  get value(): T {
    if (!this.#done) throw new Error("value is set when an action ends without an error");
    return this.#value as T;
  }

  async run(action: WaitAction): Promise<T> {
    await this.arm();
    try {
      await action();
    } catch (error) {
      await this.abandon();
      throw error;
    }
    this.#value = await this.finish();
    this.#done = true;
    return this.#value;
  }

  protected abstract arm(): Promise<void>;

  protected abstract finish(): Promise<T>;

  protected async abandon(): Promise<void> {}
}

export interface ResponseMatch {
  method?: string;
  status?: number;
  maxBodyBytes?: number;
}

export class ResponseWait extends Expectation<Response> {
  readonly #driver: ToolDriver;
  readonly #armArgs: Record<string, unknown>;
  readonly #expireMs: number;
  #waitId: string | null = null;

  constructor(driver: ToolDriver, url: string, match: ResponseMatch, timeoutMs: number) {
    super(timeoutMs);
    this.#driver = driver;
    this.#expireMs = Math.min(timeoutMs + ACTION_MARGIN_MS, EXPIRE_MS_MAX);
    this.#armArgs = withoutNone({ url, method: match.method, status: match.status, maxBodyBytes: match.maxBodyBytes, expireMs: this.#expireMs });
  }

  protected async arm(): Promise<void> {
    this.#waitId = field<string>(await this.#driver._tool("arm_response_wait", this.#armArgs), "waitId", "arm_response_wait");
  }

  protected async finish(): Promise<Response> {
    let outcome: unknown;
    try {
      outcome = await this.#driver._tool("response_wait_outcome", { waitId: this.#waitId, timeoutMs: this.timeoutMs }, this.timeoutMs);
    } catch (error) {
      if (!(error instanceof AntidetectError) || error.code !== "no_such_wait") throw error;
      const message =
        `the response wait ${this.#waitId} is gone: it expires ${this.#expireMs} ms after the arm, ` +
        `so the action ran too long, or the session closed (${error.message})`;
      throw new AntidetectError("no_such_wait", message, error.status, { cause: error });
    }
    const bodyInfo = field<{ dataBase64: string; truncated?: boolean }>(outcome, "body", "response_wait_outcome");
    const body = decodeBase64(bodyInfo.dataBase64, "response_wait_outcome");
    const request = new Request(field<CapturedRequest>(outcome, "request", "response_wait_outcome"), async () => body);
    return new Response(request, body, Boolean(bodyInfo.truncated));
  }

  // timeoutMs 0 reads at once and clears the wait; timeout is the answer when no match came, and
  // no_such_wait when the wait expired already. Both leave no wait behind.
  protected override async abandon(): Promise<void> {
    try {
      await this.#driver._tool("response_wait_outcome", { waitId: this.#waitId, timeoutMs: 0 });
    } catch (error) {
      if (error instanceof TimeoutError) return;
      if (!(error instanceof AntidetectError) || error.code !== "no_such_wait") throw error;
    }
  }
}

export class NavigationWait extends Expectation<NavigationResult> {
  readonly #driver: ToolDriver;
  readonly #wait: LoadWaitState;
  #count = 0;

  constructor(driver: ToolDriver, wait: LoadWaitState, timeoutMs: number) {
    super(timeoutMs);
    this.#driver = driver;
    this.#wait = wait;
  }

  protected async arm(): Promise<void> {
    this.#count = field<number>(await this.#driver._tool("load_state", {}), "navigationCount", "load_state");
  }

  protected async finish(): Promise<NavigationResult> {
    const args = { state: this.#wait, minNavigationCount: this.#count + 1, timeoutMs: this.timeoutMs };
    const state = await this.#driver._tool("wait_for_load_state", args, this.timeoutMs);
    return new NavigationResult(field<string>(state, "url", "wait_for_load_state"), (state as Partial<LoadState>).status ?? null);
  }
}

/**
 * Lists the tab ids first. After the action, polls the tab list for an id that was not there and
 * gives the first such tab in list order (tabs spec 2.3, D2).
 */
export class PopupWait<TTab extends { id: string }> extends Expectation<TTab> {
  readonly #host: TabLister<TTab>;
  #known = new Set<string>();

  constructor(host: TabLister<TTab>, timeoutMs: number) {
    super(timeoutMs);
    this.#host = host;
  }

  protected async arm(): Promise<void> {
    this.#known = new Set((await this.#host.tabs()).map((tab) => tab.id));
  }

  protected async finish(): Promise<TTab> {
    const deadline = performance.now() + this.timeoutMs;
    for (;;) {
      const found = (await this.#host.tabs()).find((tab) => !this.#known.has(tab.id));
      if (found !== undefined) return found;
      if (performance.now() >= deadline) {
        throw new TimeoutError("timeout", `no tab opened within ${this.timeoutMs} ms after the action`, null);
      }
      await sleep(POPUP_POLL_MS);
    }
  }
}
