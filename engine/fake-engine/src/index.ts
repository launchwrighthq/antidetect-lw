// Public surface of the reference fake engine.

export { EXIT_DELAY_MS, FakeEngine, makeHandlers, type FakeEngineOptions, type InputEvent } from "./fakeEngine.ts";
export { createEngineServer, FAKE_SERVER_HOOKS, type FakeServerHooks } from "./server.ts";
export {
  connectEngineClient,
  fakeBarInput,
  fakeDesktopPresence,
  fakeExiting,
  fakeExtensionPermissionRequest,
  fakeExtensionPolicy,
  fakeLoadedExtensions,
  fakeOneWindow,
  fakeOpenExtensionWindow,
  fakePersonInput,
  fakeProxyRouteOf,
  fakeProxyRoutes,
  fakeTabClose,
  fakeTabFetch,
  fakeShowMain,
  fakeTabProxyMenu,
  fakeWindowClose,
  type EngineClient,
} from "./client.ts";
export {
  FAIL_EXTENSION_LOAD_SWITCH,
  FAIL_EXTENSION_UNLOAD_SWITCH,
  FAKE_ENGINE_SWITCH_PREFIX,
  FAKE_LOADED_EXTENSIONS_METHOD,
  NO_EXTENSION_AUTOMATION_SWITCH,
  NO_LOAD_EXTENSIONS_SWITCH,
  readExtensionId,
} from "./loadedExtensions.ts";
export {
  ExtensionAutomation,
  FAKE_EXTENSION_PERMISSION_REQUEST_METHOD,
  FAKE_MENU_ITEM_ID,
  FAKE_OFFSCREEN_PATH,
  FAKE_OPEN_EXTENSION_WINDOW_METHOD,
  type ExtensionActivity,
  type PermissionRequest,
} from "./extensionAutomation.ts";
export {
  FAKE_EXTENSION_POLICY_METHOD,
  NO_EXTENSION_POLICY_SWITCH,
  type ExtensionPolicyRecord,
} from "./extensionPolicy.ts";
export {
  PROXY_CONNECTION_ERROR,
  NO_PROXY_ROUTES_SWITCH,
  REROUTED_ERROR,
  type ProxyRoutesRecord,
  type RoutedRequest,
  type TakenRoute,
} from "./proxyRoutes.ts";
export { RESTORE_TABS_SWITCH, type RestoredTab } from "./restoredTabs.ts";
export { type TabFetchResult } from "./routedFetch.ts";
export {
  FAKE_DESKTOP_PRESENCE_METHOD,
  NO_DESKTOP_PRESENCE_SWITCH,
  type DesktopPresenceRecord,
} from "./desktopPresence.ts";
export { writeProbeExtension, PROBE_EXTENSION_ID, type ProbeExtension } from "./probeExtension.ts";
export { EngineRpcError } from "./errors.ts";
export {
  sampleDeviceConfig,
  CHROME_141_BRANDS,
  CHROME_141_FULL_VERSION_LIST,
  sampleDesktopConfig,
  sampleMobileConfig,
} from "./sampleDeviceConfig.ts";
export {
  CHALLENGE_TOKEN,
  snapshotPage,
  findElement,
  elementAt,
  type PageModel,
  type PageElement,
  type DocumentModel,
  type ChildFrame,
  type FileChooserModel,
  type DropZoneModel,
  type ChallengeModel,
} from "./pageModel.ts";
export { buildPage, BIG_BODY_BYTES } from "./pageFixtures.ts";
export {
  DOWNLOAD_PAGE_PATH,
  DOWNLOAD_ORDER_PATH,
  DOWNLOAD_REPORT_PATH,
  DOWNLOAD_OVERSIZE_PATH,
  DOWNLOAD_DANGEROUS_PATH,
  DOWNLOAD_STREAM_PATH,
  downloadContentFor,
  isDownloadFileUrl,
} from "./fixtureRequests.ts";
export { CHALLENGE_FRAME_URL, TURNSTILE_FRAME_URL } from "./frameFixture.ts";
export { FAKE_SCREEN, FAKE_WORK_AREA } from "./windowBounds.ts";
export { FAKE_ONE_WINDOW_METHOD, NO_ONE_WINDOW_SWITCH, type OneWindowRecord } from "./oneWindow.ts";
export {
  FAKE_BAR_INPUT_METHOD,
  FAKE_EXITING_METHOD,
  FAKE_SHOW_MAIN_METHOD,
  FAKE_WINDOW_CLOSE_METHOD,
} from "./profileBarKeys.ts";
export { type PersonInput } from "./inputRing.ts";
export { REGISTER_LATENCY_MS } from "./formFixture.ts";
export { globMatches } from "./urlGlob.ts";
export { evaluateOnPage } from "./pageDom.ts";
export { FileChooserSlot, readUploadedFiles } from "./fileChooser.ts";
export { CookieJar } from "./cookieJar.ts";
export { TabSet, TabHistory, type FakeTab } from "./tabs.ts";
