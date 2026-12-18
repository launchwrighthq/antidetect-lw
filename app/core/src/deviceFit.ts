// The claims of a device that this host cannot back (hardware-leaks spec D9,
// D5, 2.9). Every complete device runs on every host: the engine lowers a GPU
// limit to the smaller of host and claim, and draws only the fonts the operator
// font store holds. Each unmet claim is one gap, which the device list shows as
// a shortfall line and the machine checks group across devices.

import type { DeviceConfig, WebglParameterValue, WebglProfileConfig, WebgpuConfig } from "@antidetect/contracts";
import { launchGpuBackend } from "@antidetect/engine-host";
import type { HostCapabilities, HostGpu, HostWebgl, HostWebgpu } from "./hostProbe.ts";
import { fontStoreKeyFor } from "./osKey.ts";

export interface DeviceFit {
  shortfalls: string[];
}

export const NO_SHORTFALLS: DeviceFit = Object.freeze({ shortfalls: [] as string[] });

export interface HostProfile {
  // null when no capability record exists; problem then says why.
  capabilities: HostCapabilities | null;
  problem: string | null;
  fontKeys: ReadonlySet<string>;
  // The OS of the host that took the record. Absent, process.platform.
  platform?: NodeJS.Platform;
}

export type GpuApi = "WebGL" | "WebGL2" | "WebGPU";

// One claim the host does not back. claim and host hold the values of a limit.
export type ClaimGap =
  | { kind: "no-context"; api: GpuApi }
  | { kind: "limit-above-host"; api: GpuApi; name: string; claim: unknown; host: unknown }
  | { kind: "alignment-below-host"; api: "WebGPU"; name: string; claim: number; host: number }
  | { kind: "limit-unreported"; api: GpuApi; name: string; claim: unknown }
  | { kind: "missing-extension"; api: GpuApi; name: string }
  | { kind: "missing-feature"; api: "WebGPU"; name: string };

function numbers(value: WebglParameterValue | undefined): number[] | null {
  if (typeof value === "number") return [value];
  if (Array.isArray(value)) return value;
  return null;
}

// MAX_ limits must not exceed the host, element by element for a list such as
// MAX_VIEWPORT_DIMS. An ALIASED_ range must lie inside the host range.
function webglLimitGap(
  api: GpuApi,
  name: string,
  claim: WebglParameterValue,
  host: WebglParameterValue | undefined,
): ClaimGap | null {
  const isMax = name.startsWith("MAX_");
  const isRange = name.startsWith("ALIASED_") && name.endsWith("_RANGE");
  if (!isMax && !isRange) return null;
  const claimed = numbers(claim);
  if (!claimed) return null;
  const hosted = numbers(host);
  if (!hosted) return { kind: "limit-unreported", api, name, claim };
  const exceeds = isRange
    ? claimed[0]! < hosted[0]! || claimed[1]! > hosted[1]!
    : claimed.some((value, index) => value > (hosted[index] ?? hosted[0]!));
  return exceeds ? { kind: "limit-above-host", api, name, claim, host } : null;
}

// A config block may lack parameters or extensions: a missing list claims nothing.
function webglGaps(api: GpuApi, claim: WebglProfileConfig, host: HostWebgl | null, fallback: HostWebgl | null): ClaimGap[] {
  if (!host) return [{ kind: "no-context", api }];
  const gaps: ClaimGap[] = [];
  for (const [name, value] of Object.entries(claim.parameters ?? {})) {
    const gap = webglLimitGap(api, name, value, host.parameters[name] ?? fallback?.parameters[name]);
    if (gap) gaps.push(gap);
  }
  const hostExtensions = new Set(host.extensions);
  for (const extension of claim.extensions ?? []) {
    if (!hostExtensions.has(extension)) gaps.push({ kind: "missing-extension", api, name: extension });
  }
  return gaps;
}

// A max limit must not exceed the host; a min limit (an alignment) must not be
// below it.
function webgpuGaps(claim: WebgpuConfig, host: HostWebgpu | null): ClaimGap[] {
  if (!host) return [{ kind: "no-context", api: "WebGPU" }];
  const gaps: ClaimGap[] = [];
  const features = new Set(host.features);
  for (const feature of claim.features ?? []) {
    if (!features.has(feature)) gaps.push({ kind: "missing-feature", api: "WebGPU", name: feature });
  }
  for (const [name, value] of Object.entries(claim.limits ?? {})) {
    const hosted = host.limits[name];
    if (hosted === undefined) gaps.push({ kind: "limit-unreported", api: "WebGPU", name, claim: value });
    else if (name.startsWith("max") && value > hosted) gaps.push({ kind: "limit-above-host", api: "WebGPU", name, claim: value, host: hosted });
    else if (name.startsWith("min") && value < hosted) gaps.push({ kind: "alignment-below-host", api: "WebGPU", name, claim: value, host: hosted });
  }
  return gaps;
}

// The record of the ANGLE backend that a launch uses (launchGpuBackend). A
// Linux record of probe version 3 always holds the vulkan backend.
export function launchGpu(capabilities: HostCapabilities, platform: NodeJS.Platform, hasWebgpu: boolean): HostGpu {
  const backend = launchGpuBackend(platform, hasWebgpu);
  if (backend === "default") return capabilities;
  if (!capabilities.vulkan) {
    throw new Error(`the host capability record has no ${backend} backend, which a ${platform} launch with a webgpu block uses; probe the engine again`);
  }
  return capabilities.vulkan;
}

// A config with no webgl, webgl2 or webgpu block claims nothing for that API.
export function gpuClaimGaps(config: DeviceConfig, capabilities: HostCapabilities, platform: NodeJS.Platform): ClaimGap[] {
  const host = launchGpu(capabilities, platform, Boolean(config.webgpu));
  const gaps: ClaimGap[] = [];
  if (config.webgl) gaps.push(...webglGaps("WebGL", config.webgl, host.webgl, host.webgl2));
  if (config.webgl2) gaps.push(...webglGaps("WebGL2", config.webgl2, host.webgl2, null));
  if (config.webgpu) gaps.push(...webgpuGaps(config.webgpu, host.webgpu));
  return gaps;
}

// "WebGL MAX_TEXTURE_SIZE", "WebGPU limit maxTextureDimension2D".
function limitLabel(api: GpuApi, name: string): string {
  return api === "WebGPU" ? `WebGPU limit ${name}` : `${api} ${name}`;
}

export function gapLine(gap: ClaimGap): string {
  switch (gap.kind) {
    case "no-context":
      return gap.api === "WebGPU" ? "WebGPU has no adapter on the host" : `${gap.api} is not available on the host`;
    case "limit-above-host":
      return `${limitLabel(gap.api, gap.name)} ${JSON.stringify(gap.claim)} exceeds the host ${JSON.stringify(gap.host)}`;
    case "alignment-below-host":
      return `${limitLabel(gap.api, gap.name)} ${gap.claim} is below the host ${gap.host}`;
    case "limit-unreported":
      return `${limitLabel(gap.api, gap.name)} is not reported by the host`;
    case "missing-extension":
      return `${gap.api} extension ${gap.name} is missing on the host`;
    case "missing-feature":
      return `WebGPU feature ${gap.name} is missing on the host`;
  }
}

export function deviceFit(config: DeviceConfig, host: HostProfile): DeviceFit {
  const shortfalls: string[] = [];
  const fontKey = fontStoreKeyFor(config);
  const { platform, platformVersion } = config.navigator.userAgentData;
  if (!fontKey) shortfalls.push(`no OS profile exists for ${platform} ${platformVersion}`);
  else if (!host.fontKeys.has(fontKey)) shortfalls.push(`the font store has no ${fontKey} fonts`);
  if (!host.capabilities) shortfalls.push(`the host GPU capabilities are unknown: ${host.problem ?? "not probed"}`);
  else shortfalls.push(...gpuClaimGaps(config, host.capabilities, host.platform ?? process.platform).map(gapLine));
  return { shortfalls };
}
