// The launch of verify-hardware.sh, built by the core's own code so the check
// cannot drift from a profile launch (hardware-leaks spec D14, 2.10).
//
//   tsx launch-plan.ts host --engine BIN [--mode headless|headful] [--engine-arg A]...
//   tsx launch-plan.ts plan --config FILE --user-data-dir DIR --engine BIN --host FILE
//       --font-store DIR [--platform P] [--remote-font-store DIR] [--engine-arg A]...
//
// host prints the capability record of hostProbe.ts; --mode headful probes in
// the X display of DISPLAY, as a headful run in Xvfb draws. plan writes the
// font set as launchFontSet does and prints {args, env, osKey, gpuBackend, fit,
// fontSet, hostProbeGpuArgs, hostSignals}. hostSignals holds the storage and
// bluetooth blocks of the launch, as a profile with this canvas seed gets them.
// --remote-font-store (run_windows.py, run_mac.py) selects the files of a store
// on another host and writes only the font set JSON.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DeviceConfig } from "@antidetect/contracts";
import { buildRealEngineCommand, launchGpuBackend, type EngineFontSet } from "../../../app/engine-host/src/engineCommand.ts";
import { vulkanDriverEnv } from "../../../app/engine-host/src/vulkanDriver.ts";
import { deviceFit } from "../../../app/core/src/deviceFit.ts";
import { FONT_SET_FILE, launchFontSet, selectFontSet } from "../../../app/core/src/fontSet.ts";
import { fontStoreKeys, readFontManifest } from "../../../app/core/src/fontStore.ts";
import { headlessGpuArgs, runHostProbe, type HostCapabilities, type ProbeMode } from "../../../app/core/src/hostProbe.ts";
import { withRectNoiseOff } from "../../../app/core/src/launchDevice.ts";
import { fontStoreKeyFor, osKeyFor } from "../../../app/core/src/osKey.ts";
import { withHostSignals } from "../../../app/core/src/storageVolume.ts";
import { profileWindow } from "../../../app/core/src/profileWindow.ts";

const IPC_SOCKET_FLAG = "--antidetect-ipc-socket=";

interface Options {
  values: Map<string, string>;
  engineArgs: string[];
}

function parse(argv: string[]): Options {
  const values = new Map<string, string>();
  const engineArgs: string[] = [];
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i]!;
    if (name.startsWith("--engine-arg=")) {
      engineArgs.push(name.slice("--engine-arg=".length));
      i -= 1;
      continue;
    }
    const value = argv[i + 1];
    if (!name.startsWith("--") || value === undefined) throw new Error(`launch-plan: bad argument ${name}`);
    if (name === "--engine-arg") engineArgs.push(value);
    else values.set(name.slice(2), value);
  }
  return { values, engineArgs };
}

function need(options: Options, name: string): string {
  const value = options.values.get(name);
  if (!value) throw new Error(`launch-plan: --${name} is required`);
  return value;
}

async function host(options: Options): Promise<unknown> {
  const mode = (options.values.get("mode") ?? "headless") as ProbeMode;
  if (mode !== "headless" && mode !== "headful") throw new Error(`launch-plan: --mode is headless or headful, not ${mode}`);
  try {
    return { capabilities: await runHostProbe(need(options, "engine"), options.engineArgs, mode), problem: null };
  } catch (error) {
    return { capabilities: null, problem: (error as Error).message };
  }
}

// The remote launchers: the store lives on the engine host, so only the
// selection runs here and the JSON names the remote paths.
async function remoteFontSet(
  config: DeviceConfig,
  userDataDir: string,
  storeDir: string,
  remoteDir: string,
  platform: NodeJS.Platform,
) {
  const fontKey = fontStoreKeyFor(config);
  const manifest = fontKey ? await readFontManifest(storeDir, fontKey) : null;
  if (!fontKey || !manifest) return null;
  const windows = platform === "win32";
  const set = selectFontSet(config, manifest, `${remoteDir}${windows ? "\\" : "/"}${fontKey}`);
  if (windows) set.files = set.files.map((file) => file.replaceAll("/", "\\"));
  await mkdir(userDataDir, { recursive: true });
  await writeFile(join(userDataDir, FONT_SET_FILE), `${JSON.stringify(set, null, 2)}\n`);
  return { path: join(userDataDir, FONT_SET_FILE), env: {} } satisfies EngineFontSet;
}

async function plan(options: Options): Promise<unknown> {
  const read = JSON.parse(await readFile(need(options, "config"), "utf8")) as DeviceConfig;
  const config = withHostSignals(read, read.noiseSeeds.canvas);
  const userDataDir = need(options, "user-data-dir");
  const storeDir = need(options, "font-store");
  const platform = (options.values.get("platform") ?? process.platform) as NodeJS.Platform;
  const remoteStore = options.values.get("remote-font-store");
  const fontSet = remoteStore
    ? await remoteFontSet(config, userDataDir, storeDir, remoteStore, platform)
    : await launchFontSet(config, userDataDir, { storeDir, platform });
  const record = JSON.parse(await readFile(need(options, "host"), "utf8")) as {
    capabilities: HostCapabilities | null;
    problem: string | null;
  };
  const fit = deviceFit(config, { ...record, fontKeys: new Set(await fontStoreKeys(storeDir)), platform });
  const gpuBackend = launchGpuBackend(platform, Boolean(config.webgpu));
  const window = profileWindow({ id: "hardware-probe", name: "hardware probe" }, config, null);
  const command = buildRealEngineCommand(need(options, "engine"), {
    userDataDir,
    socketPath: "",
    proxy: null,
    deviceConfig: withRectNoiseOff(config),
    googleServices: false,
    hideExtensions: false,
    window,
    platform,
    ...(fontSet ? { fontSet } : {}),
    // The same Vulkan driver filter as an app launch (engineHost.ts), so the
    // launch draws on the GPU whose record the fit used.
    ...(platform === "linux" ? { vulkanEnv: vulkanDriverEnv() } : {}),
    extraArgs: options.engineArgs,
  });
  // No core listens, so the launch drops the IPC socket of the session manager.
  const args = command.args.filter((arg) => !arg.startsWith(IPC_SOCKET_FLAG));
  return {
    args,
    env: command.env ?? {},
    osKey: osKeyFor(config),
    gpuBackend,
    fit,
    fontSet: fontSet ? JSON.parse(await readFile(fontSet.path, "utf8")) : null,
    hostProbeGpuArgs: headlessGpuArgs(platform, gpuBackend),
    hostSignals: { storage: config.storage ?? null, bluetooth: config.bluetooth ?? null },
  };
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const options = parse(rest);
  if (command === "host") process.stdout.write(`${JSON.stringify(await host(options))}\n`);
  else if (command === "plan") process.stdout.write(`${JSON.stringify(await plan(options))}\n`);
  else throw new Error(`launch-plan: unknown command ${command}; use host or plan`);
}

await main();
