// The host capability probe (hardware-leaks spec 2.9, D9). It starts the engine
// binary headless with no device config, over the CDP pipe (fd 3 in, fd 4
// out), and reads the host WebGL1, WebGL2 and WebGPU limits and lists. It runs
// once per ANGLE backend that a launch can use on this host (hostGpuBackends).
// The probe drops WAYLAND_DISPLAY and the session bus, and a headless probe
// also DISPLAY, so no window opens. The page comes from a loopback server,
// because navigator.gpu needs a secure context.

import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import type { WebglParameterValue } from "@antidetect/contracts";
import {
  appendToSwitchList,
  GOOGLE_DISABLE_FLAGS,
  hostGpuBackends,
  vulkanDriverEnv,
  withGpuBackendSwitches,
  type GpuBackend,
} from "@antidetect/engine-host";

export interface HostWebgl {
  parameters: Record<string, WebglParameterValue>;
  extensions: string[];
}

// The adapter as the host reports it. isFallbackAdapter is true for the
// software adapter (SwiftShader).
export interface HostAdapterInfo {
  vendor: string;
  architecture: string;
  description: string;
  isFallbackAdapter: boolean;
}

export interface HostWebgpu {
  // Absent in a record of probe version 1.
  info?: HostAdapterInfo;
  features: string[];
  limits: Record<string, number>;
}

// What one ANGLE backend gives a page.
export interface HostGpu {
  webgl: HostWebgl | null;
  webgl2: HostWebgl | null;
  webgpu: HostWebgpu | null;
}

// A stored record of an older probe version is probed again
// (hostCompatibility.ts), so no fit reads it. Version 3 adds the vulkan
// backend; a version 2 record has the same shape with no vulkan field.
export const HOST_PROBE_VERSION = 3;

// The top-level webgl, webgl2 and webgpu fields hold the default backend.
export interface HostCapabilities extends HostGpu {
  browserVersion: string;
  // Present on Linux only (hostGpuBackends).
  vulkan?: HostGpu;
}

export type ProbeMode = "headless" | "headful";

// mode "headful" is for verify-hardware.sh in Xvfb only; the core probes headless.
export type HostProbeRunner = (
  enginePath: string,
  engineArgs: readonly string[],
  mode?: ProbeMode,
) => Promise<HostCapabilities>;

const PROBE_TIMEOUT_MS = 60_000;

// The flags of the probe launch. The probe measures what a profile launch of
// the same binary gets, so it adds no switch that a launch lacks. The probe
// has no proxy, so it takes the flags of a Google-off launch: they change no
// GPU surface, and the engine then sends nothing to Google from the real
// address (app spec D44).
export const PROBE_ARGS: readonly string[] = [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--password-store=basic",
  "--disable-field-trial-config",
  ...GOOGLE_DISABLE_FLAGS,
  "--remote-debugging-pipe",
];

// A profile launch is headful. On Linux, headless falls back to SwiftShader;
// these switches give a headless browser the backend of a headful launch.
// On a host with an Intel and an NVIDIA GPU, default (gl-egl) draws on the Mesa iGPU
// with the WebGL limits and extensions of a headful launch. For vulkan, without
// --disable-vulkan-surface a headless ANGLE on Vulkan gives SwiftShader, or no
// context at all with --use-angle=vulkan. With both switches it draws on the
// NVIDIA GPU with the limits and extensions of a headful launch in Xvfb, in the
// same order. The vulkan probe gets the Vulkan
// driver filter of a launch (vulkanDriver.ts), so it reads the display GPU.
// With ANGLE on GL ES, WebGL stays on the iGPU: with the desktop compositor on
// the iGPU, the engine shares WebGL buffers through GBM on the compositor's
// device, and NVIDIA WebGL (--use-angle=vulkan or gl with PRIME offload) leaves
// the canvas empty under Wayland and Xwayland on a host with two GPUs.
// ANGLE on Vulkan with Skia on Vulkan draws there (engineCommand.ts).
export const LINUX_HEADLESS_BACKEND_ARGS: Readonly<Record<GpuBackend, readonly string[]>> = {
  default: ["--use-angle=gl-egl"],
  vulkan: ["--use-angle=vulkan", "--disable-vulkan-surface"],
};

// The engine turns on WebGPU for a config with a webgpu block (integrate.py,
// integrate_webgpu_on_linux) with these three switch values, in this order. On
// Linux such a launch uses the vulkan backend, so only that probe adds them.
export const LINUX_WEBGPU_SWITCHES: ReadonlyArray<readonly [string, string]> = [
  ["enable-features", "WebGPUService"],
  ["enable-features", "Vulkan"],
  ["disable-dawn-features", "adapter_blocklist"],
];

export { appendToSwitchList };

export function headlessGpuArgs(platform: NodeJS.Platform, backend: GpuBackend): string[] {
  return platform === "linux" ? [...LINUX_HEADLESS_BACKEND_ARGS[backend]] : [];
}

function modeArgs(mode: ProbeMode): string[] {
  if (mode === "headless") return [...PROBE_ARGS];
  return [...PROBE_ARGS.filter((arg) => arg !== "--headless=new"), "--ozone-platform=x11"];
}

// The probe flags of one backend, then the core engineArgs that a launch also
// appends. The engine adds the WebGPU switches after it reads the command line,
// so they merge into any copy that engineArgs holds. A headful probe gets no
// headless GPU switch, as a launch.
export function hostProbeArgs(
  platform: NodeJS.Platform,
  engineArgs: readonly string[] = [],
  backend: GpuBackend = "default",
  mode: ProbeMode = "headless",
): string[] {
  if (platform !== "linux") return [...modeArgs(mode), ...engineArgs];
  const gpuArgs = mode === "headless" ? headlessGpuArgs(platform, backend) : [];
  let args = [...modeArgs(mode), ...gpuArgs, ...engineArgs];
  if (backend === "vulkan") {
    for (const [name, value] of LINUX_WEBGPU_SWITCHES) args = appendToSwitchList(args, name, value);
  }
  return withGpuBackendSwitches(args, backend);
}

// Runs in the page. Every MAX_ and ALIASED_ constant of the context and of each
// supported extension, read with getParameter; typed arrays become lists.
const PROBE_EXPRESSION = `(async () => {
  function read(kind) {
    const gl = document.createElement("canvas").getContext(kind);
    if (!gl) return null;
    const parameters = {};
    const take = (source) => {
      for (const name in source) {
        if (!/^(MAX_|ALIASED_)/.test(name) || typeof source[name] !== "number") continue;
        const value = gl.getParameter(source[name]);
        if (value === null || value === undefined) continue;
        parameters[name] = typeof value === "number" ? value : Array.from(value);
      }
    };
    take(gl);
    const extensions = gl.getSupportedExtensions() || [];
    for (const name of extensions) {
      const extension = gl.getExtension(name);
      if (extension) take(extension);
    }
    while (gl.getError() !== gl.NO_ERROR) {}
    return { parameters, extensions };
  }
  let webgpu = null;
  if (navigator.gpu) {
    const adapter = await navigator.gpu.requestAdapter();
    if (adapter) {
      const limits = {};
      for (const name in adapter.limits) limits[name] = adapter.limits[name];
      const info = adapter.info || {};
      webgpu = {
        info: {
          vendor: String(info.vendor || ""),
          architecture: String(info.architecture || ""),
          description: String(info.description || ""),
          isFallbackAdapter: Boolean(info.isFallbackAdapter ?? adapter.isFallbackAdapter),
        },
        features: [...adapter.features].sort(),
        limits,
      };
    }
  }
  return { webgl: read("webgl"), webgl2: read("webgl2"), webgpu };
})()`;

interface CdpMessage {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
}

// One request at a time over the pipe; each message ends with a NUL byte.
export function cdpSession(input: Writable, output: Readable) {
  let buffer = Buffer.alloc(0);
  let nextId = 0;
  const waiting = new Map<number, { resolve(value: Record<string, unknown>): void; reject(error: Error): void }>();
  const failAll = (error: Error): void => {
    for (const pending of waiting.values()) pending.reject(error);
    waiting.clear();
  };
  // The probe kills the engine at its end, and a pipe read can then fail with ECONNRESET. With no
  // listener, that error event would end the core process.
  const onPipeError = (error: Error) => failAll(new Error(`the host probe pipe failed: ${error.message}`, { cause: error }));
  output.on("error", onPipeError);
  input.on("error", onPipeError);
  output.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (let end = buffer.indexOf(0); end >= 0; end = buffer.indexOf(0)) {
      const message = JSON.parse(buffer.subarray(0, end).toString("utf8")) as CdpMessage;
      buffer = buffer.subarray(end + 1);
      const pending = message.id === undefined ? undefined : waiting.get(message.id);
      if (!pending) continue;
      waiting.delete(message.id!);
      if (message.error) pending.reject(new Error(`CDP error: ${message.error.message}`));
      else pending.resolve(message.result ?? {});
    }
  });
  return {
    send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
      nextId += 1;
      const id = nextId;
      const body = JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) });
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        input.write(`${body}\0`);
      });
    },
    failAll,
  };
}

// The vulkan probe sees the Vulkan driver that a launch on that backend sees.
function probeEnv(mode: ProbeMode, backend: GpuBackend): NodeJS.ProcessEnv {
  const env = { ...process.env, ...(backend === "vulkan" ? vulkanDriverEnv() : {}) };
  if (mode === "headless") delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;
  delete env.DBUS_SESSION_BUS_ADDRESS;
  return env;
}

function startPageServer(): Promise<Server> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>host probe</title>");
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function readCapabilities(cdp: ReturnType<typeof cdpSession>, pageUrl: string): Promise<HostGpu & { browserVersion: string }> {
  const version = await cdp.send("Browser.getVersion");
  const target = await cdp.send("Target.createTarget", { url: "about:blank" });
  const attached = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  const sessionId = attached.sessionId as string;
  // The reply comes once the new document commits, so the evaluate runs in it.
  await cdp.send("Page.navigate", { url: pageUrl }, sessionId);
  const evaluated = await cdp.send(
    "Runtime.evaluate",
    { expression: PROBE_EXPRESSION, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  const exception = evaluated.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
  if (exception) {
    throw new Error(`the probe page threw: ${exception.exception?.description ?? exception.text ?? "unknown error"}`);
  }
  const value = (evaluated.result as { value: HostGpu }).value;
  return { browserVersion: String(version.product ?? ""), ...value };
}

// One launch per backend, one after the other, so two GPU processes never compete.
export const runHostProbe: HostProbeRunner = async (enginePath, engineArgs, mode = "headless") => {
  const server = await startPageServer();
  const pageUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const probeBackend = (backend: GpuBackend) =>
    probeOnce(enginePath, hostProbeArgs(process.platform, engineArgs, backend, mode), mode, backend, pageUrl).catch((error: Error) => {
      throw new Error(`the ${backend} backend: ${error.message}`, { cause: error });
    });
  try {
    const { browserVersion, ...gpu } = await probeBackend("default");
    const capabilities: HostCapabilities = { browserVersion, ...gpu };
    if (hostGpuBackends(process.platform).includes("vulkan")) {
      const { browserVersion: _version, ...vulkan } = await probeBackend("vulkan");
      capabilities.vulkan = vulkan;
    }
    return capabilities;
  } finally {
    server.close();
  }
};

async function probeOnce(
  enginePath: string,
  probeArgs: readonly string[],
  mode: ProbeMode,
  backend: GpuBackend,
  pageUrl: string,
): Promise<HostGpu & { browserVersion: string }> {
  const userDataDir = await mkdtemp(join(tmpdir(), "antidetect-host-probe-"));
  const args = [...probeArgs, `--user-data-dir=${userDataDir}`, "about:blank"];
  const child = spawn(enginePath, args, {
    stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    env: probeEnv(mode, backend),
    // Its own process group, so one kill also stops the GPU and renderer processes.
    detached: process.platform !== "win32",
  });
  const cdp = cdpSession(child.stdio[3] as Writable, child.stdio[4] as Readable);
  const ended = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const failed = new Promise<never>((_, reject) => {
    child.once("error", (error) => reject(new Error(`engine ${enginePath} did not start for the host probe: ${error.message}`)));
    child.once("exit", (code, signal) => reject(new Error(`engine ${enginePath} exited during the host probe: code ${code} signal ${signal}`)));
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the host probe of ${enginePath} took longer than ${PROBE_TIMEOUT_MS} ms`)), PROBE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([readCapabilities(cdp, pageUrl), failed, timeout]);
  } finally {
    clearTimeout(timer);
    cdp.failAll(new Error("the host probe ended"));
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      if (process.platform === "win32") child.kill("SIGKILL");
      else process.kill(-child.pid, "SIGKILL");
      await ended;
    }
    await rm(userDataDir, { recursive: true, force: true });
  }
}
