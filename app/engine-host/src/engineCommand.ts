// Build the command line for a real engine binary (spec section 2.2 launch).
// Each profile gets its own user-data-dir (D12) and its proxy. The device config
// rides the --antidetect-device-config switch, which the browser forwards to
// every renderer, so the renderer reads it before the first navigation and
// every fingerprint surface is set from it. The value is pure ASCII on every
// host, and compact above COMPACT_CONFIG_THRESHOLD characters.

import { gzipSync } from "node:zlib";
import {
  EXTENSION_POLICY_SWITCH,
  OFF_DESKTOP_SWITCH,
  PROXY_ROUTES_SWITCH,
  type DeviceConfig,
  type ProxyConfig,
} from "@antidetect/contracts";
import { proxyLaunchArgs, requiresTunnel } from "@antidetect/proxy";
import { CommandLineTooLongError, ExtensionPathError, UnsupportedProxyError } from "./errors.ts";
import { engineWindowArgs, type EngineWindow } from "./engineWindow.ts";
import { appendToSwitchList } from "./switchList.ts";

export interface EngineCommand {
  file: string;
  args: string[];
  // Variables added to the inherited environment of this process only.
  env?: Record<string, string>;
  // Inherited variables this process does not get. env still adds its own.
  unsetEnv?: readonly string[];
  // A file that takes stdout and stderr. Absent, stdout is dropped and stderr
  // goes to the host's stderr.
  logPath?: string;
  // Open fds 3 and 4 as the DevTools pipe (automation-port spec 2.3).
  cdpPipe?: boolean;
}

// The private font set of one launch (hardware-leaks spec 2.4). path is the
// JSON file of the --antidetect-font-set switch. env holds FONTCONFIG_FILE on
// a Linux host and is empty elsewhere.
export interface EngineFontSet {
  path: string;
  env: Record<string, string>;
}

export interface RealEngineParams {
  userDataDir: string;
  socketPath: string;
  proxy: ProxyConfig | null;
  deviceConfig: DeviceConfig;
  // The profile's Google-services toggle (spec section 2.5, option 1). false
  // adds the flags below so no data reaches Google; true adds none of them.
  googleServices: boolean;
  // The profile's Hide extensions toggle (spec D30). true adds
  // HIDE_EXTENSIONS_FLAG, which the engine forwards to every renderer.
  hideExtensions: boolean;
  // The profile's formFill option (agent-windows spec D5). false adds
  // FORM_FILL_OFF_FLAG, so a restored tab fills nothing before the launch message.
  formFill?: boolean;
  window: EngineWindow;
  // Absent, the engine draws with the host fonts.
  fontSet?: EngineFontSet;
  // The absolute version folders of the launch set, sorted by extension id by
  // the caller (profile-extensions spec 2.2). Absent or empty, no switch.
  extensions?: readonly string[];
  // The extension ids whose data the engine clears before it loads any
  // extension (profile-extensions spec 2.10). Absent or empty, no switch.
  removeExtensionData?: readonly string[];
  // Host-specific arguments from the core config, appended last.
  extraArgs: readonly string[];
  // The host OS. Absent, process.platform.
  platform?: NodeJS.Platform;
  // What a launch on the vulkan backend adds to its environment
  // (vulkanDriver.ts). Absent, nothing.
  vulkanEnv?: Record<string, string>;
  // The private compositor of a hidden launch (hiddenDisplay.ts). Absent, the
  // engine opens its window on the user's desktop.
  hiddenDisplay?: HiddenDisplayTarget;
  // A hidden launch in place (agent-display spec 2.8): the windows start off
  // the user's desktop. Never with hiddenDisplay.
  offDesktop?: boolean;
  // The handoff file of a pending cookie import (cookie-import spec 2.5).
  cookieImportPath?: string;
  // The managed storage file of the launch set (extension-settings spec 2.7).
  extensionPolicyPath?: string;
  // The route table file of the proxy rules (tab-and-domain-proxy spec 2.4).
  proxyRoutesPath?: string;
  // The profile's Playwright and Puppeteer switch (automation-port spec D1, D2).
  // true adds REMOTE_DEBUGGING_PIPE_FLAG. Absent or false, no DevTools switch.
  cdp?: boolean;
  // A headless run on a copy of the cookie files (profile-backup-transfer
  // spec 2.6). It keeps the user-data-dir, the socket, the device config and
  // extraArgs, and ignores every other field.
  headless?: true;
}

export interface HiddenDisplayTarget {
  // The absolute compositor socket path.
  waylandDisplay: string;
  busAddress: string;
  // True when the host has no GPU; the engine then draws WebGL with SwiftShader
  // and the compositor runs in software (no-GPU hidden launch spec 2.3). Absent
  // or false keeps the GPU hidden launch of a host with a display GPU.
  software?: boolean;
}

// The inherited variables a hidden engine does not get (hidden-display D9).
// libwayland reads WAYLAND_SOCKET before WAYLAND_DISPLAY.
export const HIDDEN_ENGINE_UNSET_ENV: readonly string[] = ["DISPLAY", "XAUTHORITY", "WAYLAND_SOCKET"];

// On Linux the engine turns on Chrome's Vulkan feature for a config with a
// webgpu block (integrate.py, integrate_webgpu_on_linux). With Skia on Vulkan
// and ANGLE on GL ES, a canvas held in CPU memory shows black: the GPU process
// logs "ProduceSkia ... incompatible backing: CompoundImageBacking". ANGLE on
// Vulkan draws it. This holds on a host with an Intel and an NVIDIA GPU under Wayland.
// Such a launch keeps Vulkan on the GPU that drives the display (vulkanDriver.ts).
// Without the Vulkan feature these two blank most canvases, so they go only
// with a webgpu block.
export const LINUX_VULKAN_ANGLE_FEATURES = "VulkanFromANGLE,DefaultANGLEVulkan";

// The ANGLE backend that a launch draws WebGL with. "default" is the engine's
// own choice: GL ES on Linux, D3D11 on Windows, Metal on macOS. The host probe
// (app/core/src/hostProbe.ts) records each backend of hostGpuBackends.
export type GpuBackend = "default" | "vulkan";

export function launchGpuBackend(platform: NodeJS.Platform, hasWebgpu: boolean): GpuBackend {
  return platform === "linux" && hasWebgpu ? "vulkan" : "default";
}

export function hostGpuBackends(platform: NodeJS.Platform): GpuBackend[] {
  return platform === "linux" ? ["default", "vulkan"] : ["default"];
}

export function withGpuBackendSwitches(args: readonly string[], backend: GpuBackend): string[] {
  return backend === "vulkan" ? appendToSwitchList(args, "enable-features", LINUX_VULKAN_ANGLE_FEATURES) : [...args];
}

export const HIDE_EXTENSIONS_FLAG = "--antidetect-hide-extensions";
export const FORM_FILL_OFF_FLAG = "--antidetect-form-fill-off";
export const FONT_SET_FLAG = "--antidetect-font-set";
export const DEVICE_CONFIG_FLAG = "--antidetect-device-config";
export const LOAD_EXTENSION_FLAG = "--load-extension";
export const REMOVE_EXTENSION_DATA_FLAG = "--antidetect-remove-extension-data";
export const FRAME_RATE_FLAG = "--antidetect-frame-rate";
// The page rate of a device config with no screen.refreshRate (agent-display spec 2.5).
export const DEFAULT_FRAME_RATE_HZ = 60;

export function frameRateArg(config: DeviceConfig): string {
  return `${FRAME_RATE_FLAG}=${config.screen.refreshRate ?? DEFAULT_FRAME_RATE_HZ}`;
}

// CreateProcess takes a command line of 32767 characters at most.
export const WINDOWS_COMMAND_LINE_LIMIT = 32767;

// Both switches split their value on commas, so a folder or an id with a comma
// cannot ride them. An empty list adds no switch.
export function extensionLaunchArgs(folders: readonly string[], removeIds: readonly string[]): string[] {
  const badFolder = folders.find((folder) => folder.includes(","));
  if (badFolder !== undefined) throw new ExtensionPathError(badFolder);
  const badId = removeIds.find((id) => id.includes(","));
  if (badId !== undefined) {
    throw new Error(`extension id ${badId} holds a comma, which ${REMOVE_EXTENSION_DATA_FLAG} cannot carry`);
  }
  const args: string[] = [];
  if (folders.length > 0) args.push(`${LOAD_EXTENSION_FLAG}=${folders.join(",")}`);
  if (removeIds.length > 0) args.push(`${REMOVE_EXTENSION_DATA_FLAG}=${removeIds.join(",")}`);
  return args;
}

// The length of the command line that libuv builds on Windows: each argument
// quoted by its quote_cmd_arg rules, joined by single spaces.
export function windowsCommandLineLength(file: string, args: readonly string[]): number {
  return [file, ...args].reduce((total, arg, index) => total + (index > 0 ? 1 : 0) + quoteWindowsArg(arg).length, 0);
}

function quoteWindowsArg(arg: string): string {
  if (arg === "") return '""';
  if (!/[\s"]/.test(arg)) return arg;
  if (!/["\\]/.test(arg)) return `"${arg}"`;
  // A run of backslashes doubles before a quote and at the end; a quote gets one.
  const escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return `"${escaped}"`;
}
export const COOKIE_IMPORT_FLAG = "--antidetect-cookie-import";

export function cookieImportArgs(cookieImportPath: string | undefined): string[] {
  return cookieImportPath ? [`${COOKIE_IMPORT_FLAG}=${cookieImportPath}`] : [];
}

export function extensionPolicyArgs(extensionPolicyPath: string | undefined): string[] {
  return extensionPolicyPath ? [`${EXTENSION_POLICY_SWITCH}=${extensionPolicyPath}`] : [];
}

export function proxyRoutesArgs(proxyRoutesPath: string | undefined): string[] {
  return proxyRoutesPath ? [`${PROXY_ROUTES_SWITCH}=${proxyRoutesPath}`] : [];
}
export const REMOTE_DEBUGGING_PIPE_FLAG = "--remote-debugging-pipe";
// The pipe of a CDP launch is the only DevTools channel (automation-port D2),
// so a --remote-debugging-* switch from the core config never reaches the engine.
const REMOTE_DEBUGGING_PREFIX = "--remote-debugging-";

// The engine decodes both forms in blink::antidetect::ReadDeviceConfig. A
// macOS config is 37 to 41 KB of JSON, and a Windows command line, which the
// renderer also gets, holds 32767 characters.
export const COMPACT_CONFIG_PREFIX = "z:";
export const COMPACT_CONFIG_THRESHOLD = 8 * 1024;

// JSON with every non-ASCII UTF-16 unit as a \uXXXX escape, so an astral
// character becomes a surrogate pair escape. An engine that reads the switch
// as ASCII drops the whole value at one non-ASCII character.
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u0080-\uffff]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

// The ASCII JSON, or "z:" and the base64 of its gzip above the threshold.
export function deviceConfigSwitchValue(config: DeviceConfig): string {
  const json = asciiJson(config);
  if (json.length <= COMPACT_CONFIG_THRESHOLD) return json;
  return COMPACT_CONFIG_PREFIX + gzipSync(Buffer.from(json, "ascii"), { level: 9 }).toString("base64");
}

// The features whose own Google request no page causes (app spec D44, measured
// on Chromium 141): the optimization hints, network time, the AI Mode check,
// autofill server queries, the New Tab Google bar and promo, zero-suggest
// prefetch, and the preconnect to the default search engine.
export const GOOGLE_DISABLED_FEATURES: readonly string[] = [
  "OptimizationHints",
  "NetworkTimeServiceQuerying",
  "AimEnabled",
  "AutofillServerCommunication",
  "NtpOneGoogleBar",
  "NtpMiddleSlotPromo",
  "ZeroSuggestPrefetching",
  "ZeroSuggestPrefetchingOnSRP",
  "ZeroSuggestPrefetchingOnWeb",
  "PreconnectToSearch",
];

// The engine skips /ListAccounts, the policy FCM registration and the New Tab
// doodle under this switch (integrate.py, integrate_google_services_off).
export const GOOGLE_SERVICES_OFF_FLAG = "--antidetect-google-services-off";

// Flags that stop the browser itself from calling Google when a profile turns
// Google services off (spec D24, revised by D32 and D44). No host is blocked:
// Gmail, Drive and Google sign-in on websites call clients6.google.com and
// accounts.google.com, so a host rule would break them.
export const GOOGLE_DISABLE_FLAGS: readonly string[] = [
  "--disable-sync",
  "--disable-background-networking",
  "--disable-domain-reliability",
  `--disable-features=${GOOGLE_DISABLED_FEATURES.join(",")}`,
  "--disable-component-update",
  "--no-pings",
  GOOGLE_SERVICES_OFF_FLAG,
];

export function buildRealEngineCommand(enginePath: string, params: RealEngineParams): EngineCommand {
  if (params.headless) return buildHeadlessEngineCommand(enginePath, params);
  const args = [
    `--user-data-dir=${params.userDataDir}`,
    `--antidetect-ipc-socket=${params.socketPath}`,
    `${DEVICE_CONFIG_FLAG}=${deviceConfigSwitchValue(params.deviceConfig)}`,
    "--no-first-run",
    "--no-default-browser-check",
    // A non-official Chromium build applies the field-trial testing config, which
    // turns on experimental features that stable Chrome keeps off. Two of them
    // change the network fingerprint: an extra TLS trust-anchor extension and an
    // HTTP/2 setting. Disable it so JA3/JA4 and the HTTP/2 fingerprint match
    // stable Chrome of the same version.
    "--disable-field-trial-config",
    // Reopen the last session's tabs in one window at every start, also after a
    // crash, with no "Restore pages?" prompt and no extra empty window.
    "--restore-last-session",
    "--hide-crash-restore-bubble",
  ];
  const acceptLang = acceptLangArg(params.deviceConfig.navigator.languages);
  if (acceptLang) args.push(acceptLang);
  if (!params.googleServices) args.push(...GOOGLE_DISABLE_FLAGS);
  if (params.hideExtensions) args.push(HIDE_EXTENSIONS_FLAG);
  if (params.formFill === false) args.push(FORM_FILL_OFF_FLAG);
  if (params.proxy) args.push(...engineProxyArgs(params.proxy));
  if (params.fontSet) args.push(`${FONT_SET_FLAG}=${params.fontSet.path}`);
  args.push(...cookieImportArgs(params.cookieImportPath));
  args.push(...extensionPolicyArgs(params.extensionPolicyPath));
  args.push(...proxyRoutesArgs(params.proxyRoutesPath));
  args.push(...engineWindowArgs(params.window));
  args.push(frameRateArg(params.deviceConfig));
  if (params.offDesktop) args.push(OFF_DESKTOP_SWITCH);
  const extensions = params.extensions ?? [];
  args.push(...extensionLaunchArgs(extensions, params.removeExtensionData ?? []));
  args.push(...params.extraArgs.filter((arg) => !arg.startsWith(REMOTE_DEBUGGING_PREFIX)));
  if (params.cdp) args.push(REMOTE_DEBUGGING_PIPE_FLAG);
  const platform = params.platform ?? process.platform;
  const hidden = params.hiddenDisplay;
  const software = Boolean(hidden?.software);
  // A no-GPU host has no Vulkan device, so a webgpu config falls back to the
  // default backend and software WebGL (spec 2.3, Q1).
  const backend = launchGpuBackend(platform, Boolean(params.deviceConfig.webgpu) && !software);
  const switches = withGpuBackendSwitches(args, backend);
  const command: EngineCommand = { file: enginePath, args: hidden ? onWayland(switches, software) : switches };
  if (platform === "win32") assertWindowsLength(command, extensions.length);
  const env = {
    ...params.fontSet?.env,
    ...(backend === "vulkan" ? params.vulkanEnv : {}),
    ...(hidden ? { WAYLAND_DISPLAY: hidden.waylandDisplay, DBUS_SESSION_BUS_ADDRESS: hidden.busAddress } : {}),
  };
  if (Object.keys(env).length > 0) command.env = env;
  if (hidden) command.unsetEnv = HIDDEN_ENGINE_UNSET_ENV;
  if (params.cdp) command.cdpPipe = true;
  return command;
}

function assertWindowsLength(command: EngineCommand, extensionCount: number): void {
  const length = windowsCommandLineLength(command.file, command.args);
  if (length > WINDOWS_COMMAND_LINE_LIMIT) {
    throw new CommandLineTooLongError(length, WINDOWS_COMMAND_LINE_LIMIT, extensionCount);
  }
}

export const HEADLESS_FLAG = "--headless=new";

// The inherited variables a headless engine does not get, so it can never
// reach the user's desktop. The session bus stays: without the basic store,
// the cookie key on Linux comes from the keyring over that bus.
export const HEADLESS_ENGINE_UNSET_ENV: readonly string[] = ["DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "WAYLAND_SOCKET"];

// No window, proxy or font set. The run has no proxy, so the Google flags keep
// background requests off the host address. about:blank is the one tab that
// getCookies needs (automation_target.cc DrivenTab), and it loads nothing.
// Headless Chrome sets its own ozone platform on Linux (headless_mode_util.cc).
function buildHeadlessEngineCommand(enginePath: string, params: RealEngineParams): EngineCommand {
  const args = [
    HEADLESS_FLAG,
    `--user-data-dir=${params.userDataDir}`,
    `--antidetect-ipc-socket=${params.socketPath}`,
    `${DEVICE_CONFIG_FLAG}=${deviceConfigSwitchValue(params.deviceConfig)}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-field-trial-config",
    ...GOOGLE_DISABLE_FLAGS,
    ...params.extraArgs.filter((arg) => !arg.startsWith("--ozone-platform=") && !arg.startsWith(REMOTE_DEBUGGING_PREFIX)),
    "about:blank",
  ];
  return { file: enginePath, args, unsetEnv: HEADLESS_ENGINE_UNSET_ENV };
}

// A no-GPU hidden launch draws WebGL with ANGLE SwiftShader, as verify-spoof.sh
// does (no-GPU spec 2.3). The reported WebGL vendor, renderer, limits and
// extensions still come from the device profile (patch 0005), so the page never
// reads SwiftShader.
const SOFTWARE_GL_SWITCHES: readonly string[] = ["--disable-gpu", "--enable-unsafe-swiftshader"];

// A hidden engine draws on the private Wayland compositor on both backends
// (hidden-display D2). This replaces an --ozone-platform from the core config.
// With no GPU it also adds the software WebGL switches.
function onWayland(args: readonly string[], software: boolean): string[] {
  const base = [...args.filter((arg) => !arg.startsWith("--ozone-platform=")), "--ozone-platform=wayland"];
  return software ? [...base, ...SOFTWARE_GL_SWITCHES] : base;
}

// The Accept-Language header matches navigator.languages (spec D41). Chromium
// stores --accept-lang as the selected-languages pref and adds the q-values.
export function acceptLangArg(languages: readonly string[]): string | null {
  return languages.length > 0 ? `--accept-lang=${languages.join(",")}` : null;
}

// The proxy flags and the DNS and WebRTC leak guards come from the proxy layer
// (launchArgs.ts). An authenticated proxy arrives here as the local relay. SSH
// and WireGuard need a local tunnel that the engine host does not raise yet.
export function engineProxyArgs(proxy: ProxyConfig): string[] {
  if (requiresTunnel(proxy.type)) throw new UnsupportedProxyError(proxy.type);
  return proxyLaunchArgs({ proxy });
}
