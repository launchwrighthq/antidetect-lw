import type { Box, EvaluateParams, Gesture, KeyStroke, MouseSample } from "@antidetect/contracts";
import { FakeEngine, type FakeEngineOptions } from "../../src/fakeEngine.ts";
import { sampleDesktopConfig } from "../../src/sampleDeviceConfig.ts";

export function launchedOn(url: string, options: FakeEngineOptions = {}): FakeEngine {
  const engine = new FakeEngine(options);
  engine.launch({ deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: "/tmp/p1" });
  if (url !== "") engine.navigate({ url });
  return engine;
}

export function center(box: Box): MouseSample {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, offsetMs: 0 };
}

export function snapshotBox(engine: FakeEngine, ref: string): Box {
  const element = engine.snapshot().elements.find((candidate) => candidate.ref === ref);
  if (!element) throw new Error(`the snapshot has no ${ref}`);
  return element.box;
}

export function pointer(kind: "click" | "doubleClick" | "drag" | "move", path: MouseSample[], touch = false): Gesture {
  return { type: "pointer", touch, pointer: { kind, button: "left", path } };
}

export function clickRef(engine: FakeEngine, ref: string): void {
  engine.dispatchGesture({ gesture: pointer("click", [center(snapshotBox(engine, ref))]) });
}

export function keys(...names: string[]): Gesture {
  const strokes: KeyStroke[] = names.map((key) => ({ key, dwellMs: 60, flightMs: 40 }));
  return { type: "keys", keys: { strokes } };
}

export async function json(engine: FakeEngine, script: string, extra: Omit<EvaluateParams, "script"> = {}): Promise<unknown> {
  const result = await engine.evaluate({ script, ...extra });
  if (!result.ok) throw new Error(`evaluate failed: ${result.error}`);
  return result.json;
}

export function decode(base64: string): string {
  return Buffer.from(base64, "base64").toString("utf8");
}

export function header(list: { name: string; value: string }[] | undefined, name: string): string[] {
  return (list ?? []).filter((entry) => entry.name.toLowerCase() === name.toLowerCase()).map((entry) => entry.value);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
