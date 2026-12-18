// The injector for the in-engine input path (agent-control spec 2.5, D6). It
// sends each planned gesture to the engine in one dispatchGesture call, and the
// engine replays the samples into its own window. The OS cursor does not move.

import type { Gesture, TabId } from "@antidetect/contracts";
import type { EngineClient } from "../ipcClient.ts";
import type { InjectorPlatform, InputInjector, KeyGesture, PointerGesture, ScrollGesture, TouchGesture } from "./types.ts";

export interface EngineInputInjectorOptions {
  // True for a mobile device config: the engine replays a click as a tap and a
  // scroll as a touch drag (spec D8).
  touch: boolean;
}

export class EngineInputInjector implements InputInjector {
  readonly platform: InjectorPlatform = "engine";
  private readonly client: EngineClient;
  private readonly touchScreen: boolean;

  constructor(client: EngineClient, options: EngineInputInjectorOptions) {
    this.client = client;
    this.touchScreen = options.touch;
  }

  pointer(gesture: PointerGesture, tab?: TabId): Promise<void> {
    return this.dispatch({ type: "pointer", touch: this.touchScreen, pointer: gesture }, tab);
  }

  keys(gesture: KeyGesture, tab?: TabId): Promise<void> {
    return this.dispatch({ type: "keys", keys: gesture }, tab);
  }

  scroll(gesture: ScrollGesture, tab?: TabId): Promise<void> {
    return this.dispatch({ type: "scroll", touch: this.touchScreen, scroll: gesture }, tab);
  }

  touch(gesture: TouchGesture, tab?: TabId): Promise<void> {
    return this.dispatch({ type: "touch", touch: gesture }, tab);
  }

  private async dispatch(gesture: Gesture, tab: TabId | undefined): Promise<void> {
    await this.client.call("dispatchGesture", tab === undefined ? { gesture } : { gesture, tab });
  }
}
