// Frame: one frame of the page from list_frames, a cross-origin frame included (browser-client
// spec 2.5, D5). The fields are the values at the time of the frames() call. box is in top-level
// viewport CSS pixels. Each member runs the page member of the same name with this frame id.

import type { ToolDriver } from "./driver.ts";
import { LocatorFactory } from "./locator_factory.ts";
import type { Box, EvaluateWorld, FrameInfo } from "./types/results.ts";

export interface FrameOptions {
  frame?: Frame | string;
}

export interface EvaluateOptions extends FrameOptions {
  world?: EvaluateWorld;
}

export interface WaitForFunctionOptions extends EvaluateOptions {
  pollingMs?: number;
  timeoutMs?: number;
}

export interface FrameHost extends ToolDriver {
  evaluate(script: string, arg?: unknown, options?: EvaluateOptions): Promise<unknown>;
  content(options?: FrameOptions): Promise<string>;
  screenshot(options?: FrameOptions & { clip?: Box }): Promise<Buffer>;
  waitForFunction(expression: string, arg?: unknown, options?: WaitForFunctionOptions): Promise<unknown>;
}

export function frameIdOf(frame: Frame | string | undefined): string | undefined {
  return frame instanceof Frame ? frame.frameId : frame;
}

export class Frame extends LocatorFactory {
  readonly frameId: string;
  readonly parentId: string | null;
  readonly url: string;
  readonly name: string;
  readonly origin: string;
  readonly isOopif: boolean;
  readonly box: Box | null;
  readonly visible: boolean;
  readonly loadState: string | null;
  readonly #host: FrameHost;

  constructor(host: FrameHost, info: FrameInfo) {
    super();
    this.frameId = info.frameId;
    this.parentId = info.parentFrameId ?? null;
    this.url = info.url;
    this.name = info.name ?? "";
    this.origin = info.origin ?? "";
    this.isOopif = Boolean(info.isOOPIF);
    this.box = info.box ?? null;
    this.visible = Boolean(info.visible);
    this.loadState = info.loadState ?? null;
    this.#host = host;
  }

  get isMain(): boolean {
    return this.parentId === null;
  }

  evaluate(script: string, arg?: unknown, options: { world?: EvaluateWorld } = {}): Promise<unknown> {
    return this.#host.evaluate(script, arg, { world: options.world, frame: this.frameId });
  }

  content(): Promise<string> {
    return this.#host.content({ frame: this.frameId });
  }

  screenshot(options: { clip?: Box } = {}): Promise<Buffer> {
    return this.#host.screenshot({ clip: options.clip, frame: this.frameId });
  }

  waitForFunction(expression: string, arg?: unknown, options: Omit<WaitForFunctionOptions, "frame"> = {}): Promise<unknown> {
    return this.#host.waitForFunction(expression, arg, { ...options, frame: this.frameId });
  }

  override toString(): string {
    return `Frame(${this.frameId} ${JSON.stringify(this.url)} name=${JSON.stringify(this.name)})`;
  }

  _locatorScope(): [ToolDriver, string | null] {
    return [this.#host, this.frameId];
  }
}
