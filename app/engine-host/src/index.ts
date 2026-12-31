// @antidetect/engine-host launches one engine process per profile and drives it
// over the private automation IPC (spec sections 2.2, 2.7, 2.11). Each process
// has its own user-data-dir (D12). The automation client shapes an agent action
// as human input, so a launched profile shows no automation signal.

export type { DeviceConfig, ProxyConfig } from "@antidetect/contracts";

export { createEngineHost } from "./engineHost.ts";
export type { EngineHost, EngineHostOptions, EngineLaunchOptions, EngineProcess } from "./engineHost.ts";

export { CdpPipe } from "./cdpPipe.ts";

export { connectIpcClient } from "./ipcClient.ts";
export type { EngineClient } from "./ipcClient.ts";

export { isUnknownMethod, LOAD_EXTENSIONS_TIMEOUT_MS, loadExtensions } from "./loadExtensions.ts";
export type { LoadExtensionsOptions } from "./loadExtensions.ts";

export { AutomationClient } from "./automationClient.ts";
export type {
  ActionOptions,
  AutomationClientOptions,
  DirectMethod,
  EvaluateOptions,
  NewTabOptions,
  ScrollActionOptions,
  TabOptions,
} from "./automationClient.ts";

export {
  buildRealEngineCommand,
  engineProxyArgs,
  extensionLaunchArgs,
  DEFAULT_FRAME_RATE_HZ,
  FONT_SET_FLAG,
  FRAME_RATE_FLAG,
  frameRateArg,
  GOOGLE_DISABLE_FLAGS,
  GOOGLE_DISABLED_FEATURES,
  GOOGLE_SERVICES_OFF_FLAG,
  HEADLESS_ENGINE_UNSET_ENV,
  HEADLESS_FLAG,
  hostGpuBackends,
  launchGpuBackend,
  LINUX_VULKAN_ANGLE_FEATURES,
  LOAD_EXTENSION_FLAG,
  REMOVE_EXTENSION_DATA_FLAG,
  WINDOWS_COMMAND_LINE_LIMIT,
  REMOTE_DEBUGGING_PIPE_FLAG,
  withGpuBackendSwitches,
} from "./engineCommand.ts";
export { appendToSwitchList } from "./switchList.ts";
export { displayGpuVendor, VULKAN_DRIVER_SELECT, vulkanDriverEnv } from "./vulkanDriver.ts";
export type { EngineCommand, EngineFontSet, GpuBackend, RealEngineParams } from "./engineCommand.ts";
export { engineWindowArgs } from "./engineWindow.ts";
export type { EngineWindow } from "./engineWindow.ts";
export { fakeEngineCommand } from "./fakeEngineCommand.ts";

export { childProcessSpawner } from "./processSpawner.ts";
export type { CdpStreams, ProcessSpawner, EngineProcessHandle, EngineExit } from "./processSpawner.ts";

export { waitForSocket } from "./waitForSocket.ts";
export {
  AutomationEndpointTimeoutError,
  CommandLineTooLongError,
  EngineCallError,
  ExtensionPathError,
  HiddenDisplayFailedError,
  NO_AUTOMATION_ENDPOINT_CODE,
  HiddenDisplayUnavailableError,
  UnsupportedProxyError,
} from "./errors.ts";
export {
  assertSharedPasswordStore,
  currentHiddenDisplayHost,
  hiddenDisplayTools,
  SHARED_PASSWORD_STORE,
} from "./hiddenDisplay.ts";
export type { HiddenDisplay, HiddenDisplayHost, HiddenScreen } from "./hiddenDisplay.ts";
export { currentDesktopSessionHost, desktopSessionGap } from "./desktopSession.ts";
export type { DesktopSessionHost } from "./desktopSession.ts";
export { engineHasLiveMove, LIVE_MOVE_MARKER, liveMoveCandidates } from "./engineLiveMove.ts";

export type { KeychainStore } from "./keychain.ts";

export * from "./input/index.ts";
