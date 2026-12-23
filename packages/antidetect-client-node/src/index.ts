// An async client for the Antidetect LW core daemon HTTP API. The value exports carry the names of
// the Python client's __all__ (client-languages spec D4).

export type { BackupOptions } from "./backups.ts";
export type { ExportOptions, ImportProfileOptions, OnClash, TransferPath } from "./transfers.ts";
export { Capture, type CaptureReadOptions } from "./capture.ts";
export { Client, type ClientOptions, type DeviceSummary, type OpenEphemeralOptions, type ProfileOptions, type ProfileSummary } from "./client.ts";
export type { CookieExportResult, CookiePath, ExportCookiesOptions, ImportCookiesOptions } from "./cookie_files.ts";
export {
  Downloads,
  type DownloadListOptions,
  type DownloadPolicyKind,
  type DownloadPolicyOptions,
  type DownloadWaitOptions,
  type StartDownloadOptions,
} from "./downloads.ts";
export {
  ActionDisabled,
  AntidetectError,
  ArchiveDamaged,
  BackupError,
  Busy,
  ButtonHeld,
  ButtonNotHeld,
  DaemonUnreachable,
  DiskFull,
  DomainTaken,
  EngineLacksProxyRules,
  EngineTooOld,
  EngineWithoutExtensionAutomation,
  EvaluateError,
  ExportFileMissing,
  ExtensionAutomationOff,
  ExtensionError,
  ExtensionNotInLibrary,
  ExtensionNotLoaded,
  FileChooserNotOpened,
  InvalidAutomationExtensions,
  InvalidDomain,
  InvalidExtensionPath,
  InvalidProxy,
  InvalidUrl,
  ItemDisabled,
  KeyHeld,
  KeyNotHeld,
  LiveCopyLocked,
  LiveCopyTorn,
  LiveLoadFailed,
  NavigationFailed,
  NoAction,
  NoHistory,
  NoHostPermissions,
  NoMenu,
  NoOffscreenDocument,
  NoOptionsPage,
  NoPrompt,
  NoSidePanel,
  NoSuchFrame,
  NoSuchRef,
  NoSuchTab,
  NoToolbarWindow,
  NoWorker,
  NotAProfileFile,
  NotLaunched,
  OutOfViewport,
  PassphraseTooShort,
  PopupFailed,
  ProfileBusy,
  ProfileEphemeral,
  ProfileExists,
  ProxyRuleError,
  ProxyUnreachable,
  SyncActive,
  TextInputUnavailable,
  TimeoutError,
  TooManyRules,
  TouchUnavailable,
  TransferError,
  UnknownCommand,
  UnknownMenuItem,
  UnloadFailed,
  WorkerStartTimeout,
  WrongPassphrase,
} from "./errors.ts";
export type { ExtensionMenuOptions, OpenExtensionPageOptions, WaitForExtensionSurfaceOptions } from "./extensions.ts";
export { Frame, type EvaluateOptions, type FrameOptions, type WaitForFunctionOptions } from "./frame.ts";
export { install, type Installation, type InstallOptions } from "./installer.ts";
export { launch, LaunchedClient, type LaunchOptions } from "./launcher.ts";
export type { ButtonOptions, DragOptions, HeldButtonOptions, Keyboard, Mouse, Point, Touch } from "./input_devices.ts";
export { Locator, type ClickOptions, type TimeoutOptions, type WaitState } from "./locator.ts";
export type { ExactOptions } from "./locator_factory.ts";
export { Request, Response, type HeaderPair } from "./network.ts";
export type { CaptureOptions, DialogPolicyOptions, WaitOptions } from "./page.ts";
export type { ScreenshotOptions, WaitForOptions } from "./page_api.ts";
export {
  ProviderProxy,
  Proxy,
  ScriptProxy,
  type ProviderProxyOptions,
  type ProxyInput,
  type ProxyOptions,
  type ProxyProviderId,
  type ScriptProxyOptions,
  type StaticProxyType,
} from "./proxy.ts";
export { Dialog, NavigationResult } from "./results.ts";
export { Session } from "./session.ts";
export { Tab, type TabMoveOptions, type TabProxyResult } from "./tab.ts";
export type * from "./types/results.ts";
export type { FileInput, NamedFile } from "./uploads.ts";
export { NavigationWait, PopupWait, ResponseWait, type ResponseMatch, type WaitAction } from "./waits.ts";
