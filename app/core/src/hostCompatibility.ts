// The host compatibility of the configured engine binary (hardware-leaks spec
// 2.9, D9). The first start of a binary runs the probe once and stores the
// record; a later start reads it. A failed probe is kept for this binary until
// the core restarts, and every device then names it as a shortfall. A record of
// an older probe version is probed again. createEngineCompatibility gives each
// installed engine its own probe and answers for the Latest engine
// (engine-version-updates R2).

import { stat } from "node:fs/promises";
import type { DeviceConfig } from "@antidetect/contracts";
import { deviceFit, NO_SHORTFALLS, type DeviceFit } from "./deviceFit.ts";
import type { EngineStore } from "./engineStore.ts";
import { fontStoreKeys } from "./fontStore.ts";
import type { EngineBinaryKey, HostCapabilityStore } from "./hostCapabilityStore.ts";
import { HOST_PROBE_VERSION, type HostCapabilities, type HostProbeRunner } from "./hostProbe.ts";

export interface HostState {
  capabilities: HostCapabilities | null;
  problem: string | null;
}

export type DeviceFitter = (config: DeviceConfig) => DeviceFit;

export interface HostCompatibility {
  // Probes the binary when no record exists. Resolves after the probe ends.
  state(): Promise<HostState>;
  fitter(): Promise<DeviceFitter>;
}

export interface HostCompatibilityDeps {
  enginePath: string;
  engineArgs: readonly string[];
  store: HostCapabilityStore;
  fontStoreDir: string;
  probe: HostProbeRunner;
  now?: () => Date;
  // The host OS, which picks the GPU backend of each launch. Absent, process.platform.
  platform?: NodeJS.Platform;
}

async function binaryKey(path: string): Promise<EngineBinaryKey> {
  const info = await stat(path);
  return { path, mtimeMs: Math.trunc(info.mtimeMs), size: info.size };
}

function keyText(key: EngineBinaryKey): string {
  return `${key.path}|${key.mtimeMs}|${key.size}`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createHostCompatibility(deps: HostCompatibilityDeps): HostCompatibility {
  const now = deps.now ?? (() => new Date());
  // A cache of this process only: the record itself lives in the app database.
  let current: { key: string; state: Promise<HostState> } | null = null;

  async function probeAndStore(key: EngineBinaryKey): Promise<HostState> {
    try {
      const capabilities = await deps.probe(deps.enginePath, deps.engineArgs);
      deps.store.put({ key, probedAt: now().toISOString(), capabilities });
      return { capabilities, problem: null };
    } catch (error) {
      return { capabilities: null, problem: `the probe of ${deps.enginePath} failed (${message(error)}); restart the core to probe again` };
    }
  }

  async function state(): Promise<HostState> {
    let key: EngineBinaryKey;
    try {
      key = await binaryKey(deps.enginePath);
    } catch (error) {
      return { capabilities: null, problem: `the engine binary ${deps.enginePath} cannot be read (${message(error)})` };
    }
    const stored = deps.store.get(key);
    if (stored?.probeVersion === HOST_PROBE_VERSION) return { capabilities: stored.capabilities, problem: null };
    if (current?.key !== keyText(key)) current = { key: keyText(key), state: probeAndStore(key) };
    return current.state;
  }

  return {
    state,
    async fitter(): Promise<DeviceFitter> {
      const [host, fontKeys] = await Promise.all([state(), fontStoreKeys(deps.fontStoreDir)]);
      const profile = { ...host, fontKeys: new Set(fontKeys), platform: deps.platform ?? process.platform };
      return (config) => deviceFit(config, profile);
    },
  };
}

export interface EngineCompatibilityDeps extends Omit<HostCompatibilityDeps, "enginePath"> {
  engines: EngineStore;
}

export interface EngineCompatibility extends HostCompatibility {
  // Probes each usable real engine that has no record. Resolves after every probe ends.
  probeAll(): Promise<HostState[]>;
}

// The fake engine draws nothing, so it backs every device claim.
const FAKE_STATE: HostState = { capabilities: null, problem: "the Latest engine is the fake test engine, which takes no hardware probe" };

export function createEngineCompatibility(deps: EngineCompatibilityDeps): EngineCompatibility {
  const { engines, ...shared } = deps;
  // One per binary path; each keeps its own record in host_capabilities.
  const byPath = new Map<string, HostCompatibility>();
  function forPath(enginePath: string): HostCompatibility {
    let compatibility = byPath.get(enginePath);
    if (!compatibility) {
      compatibility = createHostCompatibility({ ...shared, enginePath });
      byPath.set(enginePath, compatibility);
    }
    return compatibility;
  }
  function latest(): HostCompatibility | null {
    const path = engines.latest()?.path;
    return path ? forPath(path) : null;
  }
  return {
    state: () => latest()?.state() ?? Promise.resolve(FAKE_STATE),
    fitter: () => latest()?.fitter() ?? Promise.resolve(() => NO_SHORTFALLS),
    probeAll: () =>
      Promise.all(
        engines
          .list()
          .flatMap((engine) => (engine.condition === "ok" && engine.path ? [forPath(engine.path).state()] : [])),
      ),
  };
}
