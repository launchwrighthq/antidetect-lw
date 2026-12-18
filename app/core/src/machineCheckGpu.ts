// The WebGL limits, WebGL extensions and WebGPU machine checks (hardware-leaks
// spec 2.9). Each claim gap of each complete device groups by API and name, so
// one shortfall line counts the devices it touches. The engine keeps the
// smaller of host and claim (antidetect_webgl_profile.cc ClaimedLimit), and a
// host null value stays null (ClaimedParameter).

import type { DeviceConfig, MachineCheck, MachineShortfall } from "@antidetect/contracts";
import { gpuClaimGaps, launchGpu, type ClaimGap, type GpuApi } from "./deviceFit.ts";
import type { HostCapabilities } from "./hostProbe.ts";

interface GapGroup {
  gap: ClaimGap;
  // Each distinct claimed value, keyed by its text.
  claims: Map<string, number>;
  devices: number;
}

function valueText(name: string, value: unknown): string {
  if (!Array.isArray(value)) return String(value);
  return name.endsWith("_RANGE") ? `${value[0]} to ${value[1]}` : value.join(" x ");
}

// The size of a claim, to name the largest: the upper end of a range, the
// first element of a list such as MAX_VIEWPORT_DIMS.
function claimSize(name: string, value: unknown): number {
  if (!Array.isArray(value)) return Number(value);
  return Number(name.endsWith("_RANGE") ? value[1] : value[0]);
}

// "16384", or "up to 32768" when the devices claim more than one value. An
// alignment names the smallest claim.
function claimText(group: GapGroup): string {
  const entries = [...group.claims.entries()];
  if (entries.length === 1) return entries[0]![0];
  const lowest = group.gap.kind === "alignment-below-host";
  const [text] = entries.reduce((best, entry) => ((lowest ? entry[1] < best[1] : entry[1] > best[1]) ? entry : best));
  return `${lowest ? "down to" : "up to"} ${text}`;
}

// What a page reads: "the claimed 8", or "the claimed values" for several.
function readText(group: GapGroup): string {
  return group.claims.size === 1 ? `the claimed ${claimText(group)}` : "the claimed values";
}

function label(api: GpuApi, name: string): string {
  return api === "WebGPU" ? `WebGPU limit ${name}` : `${api} ${name}`;
}

function shortfallOf(group: GapGroup): MachineShortfall {
  const { gap, devices } = group;
  switch (gap.kind) {
    case "no-context":
      return {
        what: gap.api === "WebGPU" ? "WebGPU has no adapter on this machine" : `${gap.api} is not available on this machine`,
        devices,
        instead: gap.api === "WebGPU" ? "Pages that request a WebGPU adapter get none." : `Pages get no ${gap.api} context.`,
      };
    case "limit-above-host": {
      const host = valueText(gap.name, gap.host);
      return {
        what: `${label(gap.api, gap.name)}: devices claim ${claimText(group)}, this machine has ${host}`,
        devices,
        instead: `Pages read ${readText(group)}; the real limit stays ${host}.`,
      };
    }
    case "alignment-below-host":
      return {
        what: `${label(gap.api, gap.name)}: devices claim ${claimText(group)}, this machine needs ${gap.host}`,
        devices,
        instead: `Pages read ${readText(group)}; the real alignment stays ${gap.host}.`,
      };
    case "limit-unreported":
      return {
        what: `${label(gap.api, gap.name)}: this machine does not report it`,
        devices,
        instead:
          gap.api === "WebGPU"
            ? `Pages read ${readText(group)}; this machine has no such limit.`
            : `Pages read no value; the real device reports ${claimText(group)}.`,
      };
    case "missing-extension":
      return {
        what: `${gap.api} extension ${gap.name}`,
        devices,
        instead: "Pages do not find it in getSupportedExtensions(), and getExtension() returns null.",
      };
    case "missing-feature":
      return {
        what: `WebGPU feature ${gap.name}`,
        devices,
        instead: "Pages read it in adapter.features, but a requestDevice() that requires it fails.",
      };
  }
}

function groupKey(gap: ClaimGap): string {
  return `${gap.kind}|${gap.api}|${"name" in gap ? gap.name : ""}`;
}

// The gaps of every device, grouped. A device counts once per group.
function groupGaps(configs: readonly DeviceConfig[], capabilities: HostCapabilities, platform: NodeJS.Platform): GapGroup[] {
  const groups = new Map<string, GapGroup>();
  for (const config of configs) {
    const seen = new Set<string>();
    for (const gap of gpuClaimGaps(config, capabilities, platform)) {
      const key = groupKey(gap);
      const group = groups.get(key) ?? { gap, claims: new Map<string, number>(), devices: 0 };
      if ("claim" in gap) group.claims.set(valueText(gap.name, gap.claim), claimSize(gap.name, gap.claim));
      if (!seen.has(key)) group.devices += 1;
      seen.add(key);
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

function byDevices(a: MachineShortfall, b: MachineShortfall): number {
  return b.devices - a.devices || a.what.localeCompare(b.what);
}

function check(base: Omit<MachineCheck, "pass" | "explanation">, pass: string, fail: string): MachineCheck {
  const ok = base.shortfalls.length === 0;
  return { ...base, pass: ok, explanation: ok ? pass : fail, shortfalls: [...base.shortfalls].sort(byDevices) };
}

// SwiftShader is the fallback adapter of Dawn; its info reads google/swiftshader.
// The adapter is the one of the backend that a launch with a webgpu block uses.
function isSoftwareAdapter(capabilities: HostCapabilities, platform: NodeJS.Platform): boolean {
  const info = launchGpu(capabilities, platform, true).webgpu?.info;
  if (!info) return false;
  return info.isFallbackAdapter || /swiftshader/i.test(`${info.vendor} ${info.architecture} ${info.description}`);
}

// Each device compares with the record of the backend that its launch uses.
export function gpuChecks(configs: readonly DeviceConfig[], capabilities: HostCapabilities, platform: NodeJS.Platform): MachineCheck[] {
  const shortfalls = groupGaps(configs, capabilities, platform).map((group) => ({ group, shortfall: shortfallOf(group) }));
  const pick = (test: (gap: ClaimGap) => boolean) =>
    shortfalls.filter(({ group }) => test(group.gap)).map(({ shortfall }) => shortfall);
  const webgpu = check(
    { id: "webgpu", title: "WebGPU", shortfalls: pick((gap) => gap.api === "WebGPU") },
    "WebGPU runs on a real GPU and meets the limits and features that the complete devices claim.",
    "WebGPU on this machine does not back every claim. Pages read the claimed adapter, limits and features, and the engine keeps the real limits.",
  );
  return [
    check(
      { id: "webgl-limits", title: "WebGL limits", shortfalls: pick((gap) => gap.api !== "WebGPU" && gap.kind !== "missing-extension") },
      "This machine meets every WebGL and WebGL2 limit that the complete devices claim.",
      "Some devices claim higher WebGL limits than this machine has. Pages read the claimed values, and the engine keeps the real limits. Only a page that draws above a real limit can see the gap.",
    ),
    check(
      { id: "webgl-extensions", title: "WebGL extensions", shortfalls: pick((gap) => gap.kind === "missing-extension") },
      "This machine has every WebGL extension that the complete devices claim.",
      "Some devices claim WebGL extensions that this machine lacks. A profile lists only the claimed extensions that this machine has.",
    ),
    isSoftwareAdapter(capabilities, platform) ? withSoftwareAdapter(webgpu, configs) : webgpu,
  ];
}

// The software adapter leads the WebGPU shortfalls: it touches every WebGPU claim.
function withSoftwareAdapter(webgpu: MachineCheck, configs: readonly DeviceConfig[]): MachineCheck {
  const software: MachineShortfall = {
    what: "WebGPU runs on the software fallback adapter (SwiftShader), not on a GPU",
    devices: configs.filter((config) => config.webgpu).length,
    instead: "Pages read the claimed adapter. WebGPU work runs on the CPU, slower than on a real GPU.",
  };
  return {
    ...webgpu,
    pass: false,
    explanation: "WebGPU on this machine runs without a GPU. Pages read the claimed adapter, limits and features, and the engine keeps the real limits.",
    shortfalls: [software, ...webgpu.shortfalls],
  };
}

// The three GPU checks when no capability record exists.
export function unprobedGpuChecks(completeDevices: number): MachineCheck[] {
  const shortfalls = [
    {
      what: "No capability record for this engine binary",
      devices: completeDevices,
      instead: "Pages read the claimed values; the real limits are unknown.",
    },
  ];
  const explanation = "The hardware probe gave no capability record, so this check cannot run. Every profile still launches.";
  return [
    { id: "webgl-limits", title: "WebGL limits", pass: false, explanation, shortfalls },
    { id: "webgl-extensions", title: "WebGL extensions", pass: false, explanation, shortfalls },
    { id: "webgpu", title: "WebGPU", pass: false, explanation, shortfalls },
  ];
}
