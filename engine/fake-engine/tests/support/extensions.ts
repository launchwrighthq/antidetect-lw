import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import type { FakeEngine } from "../../src/fakeEngine.ts";
import { writeProbeExtension, type ProbeExtension, type ProbeOptions } from "../../src/probeExtension.ts";
import { launchedOn } from "./engine.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function probeFolder(options: ProbeOptions = {}): ProbeExtension {
  const dir = mkdtempSync(join(tmpdir(), "fake-engine-probe-"));
  dirs.push(dir);
  return writeProbeExtension(join(dir, "probe"), options);
}

// A launched engine on a web page with the probe in its launch set.
export function withProbe(options: { on?: boolean; popup?: boolean } = {}): { engine: FakeEngine; probe: ProbeExtension } {
  const probe = probeFolder(options.popup === undefined ? {} : { popup: options.popup });
  const engine = launchedOn("https://example.com/page", { loadExtensions: [probe.folder] });
  if (options.on ?? true) engine.extensionAutomation.setEnabled({ enabled: true });
  return { engine, probe };
}

export function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

export async function asyncCodeOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}
