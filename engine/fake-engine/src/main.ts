// CLI entry for the reference fake engine. It starts a socket server that
// speaks the engineIpc contract. The device config arrives over the wire in the
// launch request. The arguments are the socket path, the switches of the real
// engine that the fake reads, such as the two extension switches of
// profile-extensions spec 2.2 and 2.10, and, for a launch with a pending cookie
// import, the handoff file (cookieImportFile.ts).
//
//   tsx src/main.ts --socket /tmp/antidetect-fake.sock [--load-extension=<a>,<b>]
//     [--antidetect-remove-extension-data=<id>,<id>] [--antidetect-cookie-import=<path>]
//     [--fake-engine-no-load-extensions] [--fake-engine-fail-extension-load]
//     [--fake-engine-fail-extension-unload]
//     [--fake-engine-no-extension-automation] [--antidetect-extension-policy=<path>]
//     [--fake-engine-no-extension-policy] [--antidetect-proxy-routes=<path>]
//     [--fake-engine-no-proxy-routes] [--fake-engine-restore-tabs=<path>]
//     [--antidetect-off-desktop] [--fake-engine-no-desktop-presence]
//     [--fake-engine-no-one-window]
//
// The core service, or a package integration test, connects with
// connectEngineClient and drives the engine.

import { EXTENSION_POLICY_SWITCH, OFF_DESKTOP_SWITCH, PROXY_ROUTES_SWITCH } from "@antidetect/contracts";
import { cookieImportPathArg, readCookieImportFile } from "./cookieImportFile.ts";
import { NO_DESKTOP_PRESENCE_SWITCH } from "./desktopPresence.ts";
import { NO_EXTENSION_POLICY_SWITCH } from "./extensionPolicy.ts";
import { FakeEngine, makeHandlers, type FakeEngineOptions } from "./fakeEngine.ts";
import { NO_ONE_WINDOW_SWITCH } from "./oneWindow.ts";
import {
  FAIL_EXTENSION_LOAD_SWITCH,
  FAIL_EXTENSION_UNLOAD_SWITCH,
  NO_EXTENSION_AUTOMATION_SWITCH,
  NO_LOAD_EXTENSIONS_SWITCH,
} from "./loadedExtensions.ts";
import { NO_PROXY_ROUTES_SWITCH } from "./proxyRoutes.ts";
import { RESTORE_TABS_SWITCH, readRestoredTabs } from "./restoredTabs.ts";
import { createEngineServer } from "./server.ts";

function readSocketArg(argv: string[]): string {
  const index = argv.indexOf("--socket");
  if (index === -1 || index + 1 >= argv.length) {
    throw new Error("usage: fake-engine --socket <path>");
  }
  const value = argv[index + 1];
  if (value === undefined || value === "") {
    throw new Error("usage: fake-engine --socket <path>");
  }
  return value;
}

// The comma list of the last copy of --name=, as Chromium reads a switch.
// Absent, undefined.
function readListSwitch(argv: readonly string[], name: string): string[] | undefined {
  const prefix = `--${name}=`;
  const value = argv.filter((arg) => arg.startsWith(prefix)).at(-1)?.slice(prefix.length);
  return value === undefined ? undefined : value.split(",").filter((item) => item !== "");
}

// The value of the last copy of the switch, as Chromium reads it. Absent, undefined.
function readValueSwitch(argv: readonly string[], name: string): string | undefined {
  const prefix = `${name}=`;
  return argv.filter((arg) => arg.startsWith(prefix)).at(-1)?.slice(prefix.length);
}

function extensionOptions(argv: readonly string[]): FakeEngineOptions {
  const loadExtensions = readListSwitch(argv, "load-extension");
  const removeExtensionData = readListSwitch(argv, "antidetect-remove-extension-data");
  const extensionPolicyPath = readValueSwitch(argv, EXTENSION_POLICY_SWITCH);
  return {
    ...(loadExtensions === undefined ? {} : { loadExtensions }),
    ...(removeExtensionData === undefined ? {} : { removeExtensionData }),
    ...(extensionPolicyPath === undefined ? {} : { extensionPolicyPath }),
    withoutExtensionPolicy: argv.includes(NO_EXTENSION_POLICY_SWITCH),
    withoutLoadExtensions: argv.includes(NO_LOAD_EXTENSIONS_SWITCH),
    failExtensionLoads: argv.includes(FAIL_EXTENSION_LOAD_SWITCH),
    failExtensionUnloads: argv.includes(FAIL_EXTENSION_UNLOAD_SWITCH),
    withoutExtensionAutomation: argv.includes(NO_EXTENSION_AUTOMATION_SWITCH),
  };
}

function proxyOptions(argv: readonly string[]): FakeEngineOptions {
  const proxyRoutesPath = readValueSwitch(argv, PROXY_ROUTES_SWITCH);
  const restoreTabsPath = readValueSwitch(argv, RESTORE_TABS_SWITCH);
  return {
    ...(proxyRoutesPath === undefined ? {} : { proxyRoutesPath }),
    ...(restoreTabsPath === undefined ? {} : { restoreTabs: readRestoredTabs(restoreTabsPath) }),
    withoutProxyRoutes: argv.includes(NO_PROXY_ROUTES_SWITCH),
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const socketPath = readSocketArg(argv);
  const importPath = cookieImportPathArg(argv);
  const engine = new FakeEngine({
    ...extensionOptions(argv),
    ...proxyOptions(argv),
    offDesktop: argv.includes(OFF_DESKTOP_SWITCH),
    withoutDesktopPresence: argv.includes(NO_DESKTOP_PRESENCE_SWITCH),
    withoutOneWindow: argv.includes(NO_ONE_WINDOW_SWITCH),
    exitProcess: () => process.exit(0),
    ...(importPath === undefined ? {} : { cookieImport: readCookieImportFile(importPath) }),
  });
  await createEngineServer(makeHandlers(engine), socketPath);
  process.stdout.write(`fake-engine listening on ${socketPath}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`fake-engine failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
