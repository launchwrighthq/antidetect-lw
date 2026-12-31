// The engine host (spec sections 2.2, 2.7, 2.11). It launches one engine process
// per profile with that profile's device config, proxy and isolated
// user-data-dir, then speaks the engineIpc contract over the local socket. A
// real engine binary runs when the launch sets enginePath; otherwise the
// reference fake engine runs for tests. Each launch picks its own engine
// (engine-version-updates D12). A proxy with credentials gets a local relay
// (app/proxy relay.ts) that starts before the engine and stops when the
// session closes or the engine exits. The engine sees only the relay address.
// A launch with a lease manager always runs through a relay on that manager.
// A hidden launch starts a private compositor first and stops it after the
// engine exits, for every cause (hidden-display spec 2.2).

import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { OFF_DESKTOP_SWITCH, type DeviceConfig, type EngineParams, type EngineResult, type ProxyConfig, type SetCookieResult } from "@antidetect/contracts";
import { relayRequired, startProxyRelay, type LeaseManager, type ProxyRelay } from "@antidetect/proxy";
import { connectIpcClient, type EngineClient } from "./ipcClient.ts";
import { CdpPipe } from "./cdpPipe.ts";
import { buildRealEngineCommand, cookieImportArgs, extensionLaunchArgs, extensionPolicyArgs, proxyRoutesArgs, type EngineCommand, type EngineFontSet } from "./engineCommand.ts";
import {
  assertSharedPasswordStore,
  startHiddenDisplay,
  type HiddenDisplay,
  type HiddenScreen,
} from "./hiddenDisplay.ts";
import { vulkanDriverEnv } from "./vulkanDriver.ts";
import type { EngineWindow } from "./engineWindow.ts";
import { FAKE_ENGINE_SWITCH_PREFIX, fakeEngineCommand } from "./fakeEngineCommand.ts";
import { AutomationEndpointTimeoutError, EngineCallError, NO_AUTOMATION_ENDPOINT_CODE } from "./errors.ts";
import {
  childProcessSpawner,
  type EngineExit,
  type EngineProcessHandle,
  type ProcessSpawner,
} from "./processSpawner.ts";
import { exitsWithin, stopProcess } from "./stopProcess.ts";
import { waitForSocket } from "./waitForSocket.ts";

export interface EngineLaunchOptions {
  // The real engine binary of this launch. Unset runs the reference fake engine.
  enginePath?: string;
  // Whether the engine build has the automation endpoint. True: a socket that
  // stays closed fails the launch. False: a plain browser, with no long wait.
  // Absent, unknown: the full wait, then a plain browser.
  automationEndpoint?: boolean;
  deviceConfig: DeviceConfig;
  proxy: ProxyConfig | null;
  userDataDir: string;
  socketPath: string;
  // The profile's Google-services toggle (spec section 2.5, option 1). It reaches
  // the real engine as command-line flags; the fake engine ignores it.
  googleServices: boolean;
  // Hide the installed extensions from websites (spec D30). A real-engine flag;
  // the fake engine ignores it.
  hideExtensions: boolean;
  // The profile's formFill option (agent-windows spec D5). False goes into the
  // launch message; absent means on.
  formFill?: boolean;
  // The window title, color, size and Linux class (spec D37). Real engine only.
  window: EngineWindow;
  // The private font set of the launch (hardware-leaks spec 2.4). Real engine only.
  fontSet?: EngineFontSet;
  // The lease of a provider or script proxy (spec 2026-11-19-programmable-proxy
  // D2). When set, the engine reaches it through a relay and proxy is ignored.
  // The host stops the manager when the engine exits or the launch fails.
  leaseManager?: LeaseManager;
  // The private screen of a hidden launch. Absent, the window opens on the
  // user's desktop. Real engine only; the fake engine ignores it.
  display?: HiddenScreen;
  // A hidden launch in place (agent-display spec 2.8): the engine starts with
  // its windows off the user's desktop and can move them live. Never with
  // display. Both engines get the switch.
  offDesktop?: true;
  // The absolute version folders of the launch set, sorted by extension id
  // (profile-extensions spec 2.2). Both engines get them. Absent, none.
  extensions?: readonly string[];
  // The extension ids whose data the engine clears before it loads any
  // extension (profile-extensions spec 2.10). Absent, none.
  removeExtensionData?: readonly string[];
  // The handoff file of a pending cookie import (cookie-import spec 2.5). Both
  // engines get it as a switch. The core deletes the file, never the host.
  cookieImportPath?: string;
  // The managed storage file of the launch set (extension-settings spec 2.7).
  // Both engines get it as a switch. Absent, no switch.
  extensionPolicyPath?: string;
  // The route table file of the proxy rules (tab-and-domain-proxy spec 2.4).
  // Both engines get it as a switch. Absent or headless, no switch.
  proxyRoutesPath?: string;
  // Open the DevTools pipe (automation-port spec D1, D2). Real engine only; the
  // fake engine has no CDP (D12).
  cdp?: boolean;
  // A headless run with no window, proxy, font set or hidden display
  // (profile-backup-transfer spec 2.6). The proxy is ignored and a lease
  // manager is refused. The fake engine runs as usual.
  headless?: true;
}

export interface EngineProcess {
  sessionId: string;
  socketPath: string;
  pid: number;
  client: EngineClient;
  // The ids the engine cleared at this launch (LaunchResult.removedExtensionData).
  // The host always sets it, empty when the launch cleared none or the engine
  // has no endpoint. Optional so a hand-built test process need not carry it.
  removedExtensionData?: string[];
  // The DevTools pipe of a real launch with cdp, else null. It closes when the
  // engine exits.
  cdp: CdpPipe | null;
  // Resolves when the engine process exits, for example when the user closes
  // the browser window.
  exited: Promise<EngineExit>;
  close(): Promise<void>;
  // The launch answer to a startup cookie import. Absent with no import, and
  // for an engine with no automation endpoint.
  cookieImport?: SetCookieResult[];
}

export interface EngineHost {
  launch(options: EngineLaunchOptions): Promise<EngineProcess>;
}

export interface EngineHostOptions {
  // Extra real-engine arguments for one host, such as --no-sandbox where the
  // kernel blocks the Chromium sandbox.
  // The fake engine takes only the ones that start with --fake-engine-.
  engineArgs?: readonly string[];
  spawner?: ProcessSpawner;
  connect?: (socketPath: string) => Promise<EngineClient>;
  startupTimeoutMs?: number;
  // How long a real engine gets to open its automation socket. A cold start on a
  // loaded 20-core machine took more than 20 s, so the default is 60 s.
  endpointGraceMs?: number;
  // How long a stopped engine gets to exit after SIGTERM before SIGKILL. A close
  // resolves only after the exit, so the caller can remove the user-data-dir.
  stopGraceMs?: number;
  // How long a stop waits for the windows to close before the SIGTERM.
  windowCloseGraceMs?: number;
  startRelay?: (upstream: ProxyConfig) => Promise<ProxyRelay>;
  startLeaseRelay?: (manager: LeaseManager) => Promise<ProxyRelay>;
  // runParent is the folder of the engine socket.
  startHiddenDisplay?: (screen: HiddenScreen, runParent: string) => Promise<HiddenDisplay>;
}

export function createEngineHost(options: EngineHostOptions = {}): EngineHost {
  const spawner = options.spawner ?? childProcessSpawner();
  const connect = options.connect ?? connectIpcClient;
  const startupTimeoutMs = options.startupTimeoutMs ?? 10_000;
  const endpointGraceMs = options.endpointGraceMs ?? 60_000;
  const stopGraceMs = options.stopGraceMs ?? 10_000;
  const windowCloseGraceMs = options.windowCloseGraceMs ?? WINDOW_CLOSE_GRACE_MS;
  const startRelay = options.startRelay ?? ((upstream: ProxyConfig) => startProxyRelay(upstream));
  const startLeaseRelay = options.startLeaseRelay ?? ((manager: LeaseManager) => startProxyRelay(manager));
  const startHidden =
    options.startHiddenDisplay ?? ((screen: HiddenScreen, runParent: string) => startHiddenDisplay(screen, runParent));

  function engineCommand(
    launchOptions: EngineLaunchOptions,
    proxy: ProxyConfig | null,
    display: HiddenDisplay | null,
  ): EngineCommand {
    const extensions = launchOptions.extensions ?? [];
    const removeExtensionData = launchOptions.removeExtensionData ?? [];
    const proxyRoutesPath = launchOptions.headless ? undefined : launchOptions.proxyRoutesPath;
    if (!launchOptions.enginePath) {
      const switches = [
        ...extensionLaunchArgs(extensions, removeExtensionData),
        ...cookieImportArgs(launchOptions.cookieImportPath),
        ...extensionPolicyArgs(launchOptions.extensionPolicyPath),
        ...proxyRoutesArgs(proxyRoutesPath),
        ...(launchOptions.offDesktop ? [OFF_DESKTOP_SWITCH] : []),
        ...(options.engineArgs ?? []).filter((arg) => arg.startsWith(FAKE_ENGINE_SWITCH_PREFIX)),
      ];
      return fakeEngineCommand(launchOptions.socketPath, switches);
    }
    return buildRealEngineCommand(launchOptions.enginePath, {
      userDataDir: launchOptions.userDataDir,
      socketPath: launchOptions.socketPath,
      proxy,
      deviceConfig: launchOptions.deviceConfig,
      googleServices: launchOptions.googleServices,
      hideExtensions: launchOptions.hideExtensions,
      ...(launchOptions.formFill === false ? { formFill: false } : {}),
      window: launchOptions.window,
      extensions,
      removeExtensionData,
      ...(launchOptions.fontSet ? { fontSet: launchOptions.fontSet } : {}),
      ...(launchOptions.cookieImportPath ? { cookieImportPath: launchOptions.cookieImportPath } : {}),
      ...(launchOptions.extensionPolicyPath ? { extensionPolicyPath: launchOptions.extensionPolicyPath } : {}),
      ...(proxyRoutesPath ? { proxyRoutesPath } : {}),
      extraArgs: options.engineArgs ?? [],
      vulkanEnv: vulkanDriverEnv(),
      ...(display ? { hiddenDisplay: { waylandDisplay: display.waylandDisplay, busAddress: display.busAddress, software: display.software } } : {}),
      ...(launchOptions.offDesktop ? { offDesktop: true } : {}),
      ...(launchOptions.cdp ? { cdp: true } : {}),
      ...(launchOptions.headless ? { headless: true as const } : {}),
    });
  }

  async function launchEngine(launchOptions: EngineLaunchOptions, proxy: ProxyConfig | null): Promise<EngineProcess> {
    // A folder with a comma fails here, before any folder, display or process.
    extensionLaunchArgs(launchOptions.extensions ?? [], launchOptions.removeExtensionData ?? []);
    await mkdir(launchOptions.userDataDir, { recursive: true });
    const screen = launchOptions.enginePath && !launchOptions.headless ? launchOptions.display : undefined;
    if (screen) assertSharedPasswordStore(options.engineArgs ?? []);
    const display = screen ? await startHidden(screen, dirname(launchOptions.socketPath)) : null;
    let process: EngineProcessHandle;
    let command: EngineCommand;
    try {
      command = engineCommand(launchOptions, proxy, display);
      process = spawner.spawn(command);
    } catch (error) {
      await display?.stop();
      throw error;
    }
    if (display) stopWhenDisplayExits(process, display);
    let engine: EngineProcess;
    try {
      engine = await attach(process, launchOptions, proxy, cdpPipeOf(process, command));
    } catch (error) {
      // A failed launch must not leave a browser running on the profile folder.
      await stopProcess(process, stopGraceMs);
      await removeSocket(launchOptions.socketPath);
      await display?.stop();
      throw error;
    }
    return display ? withHiddenDisplay(engine, display) : engine;
  }

  // An engine that loses its compositor has no screen. It exits by itself, and
  // the stop makes sure; the session then ends through exited.
  function stopWhenDisplayExits(process: EngineProcessHandle, display: HiddenDisplay): void {
    let engineExited = false;
    void process.exited.then(() => {
      engineExited = true;
    });
    void display.exited.then(() => (engineExited ? undefined : stopProcess(process, stopGraceMs)));
  }

  async function attach(
    process: EngineProcessHandle,
    launchOptions: EngineLaunchOptions,
    proxy: ProxyConfig | null,
    cdp: CdpPipe | null,
  ): Promise<EngineProcess> {
    const real = launchOptions.enginePath !== undefined;
    const endpointWaitMs =
      launchOptions.automationEndpoint === false ? Math.min(endpointGraceMs, EARLY_EXIT_MS) : endpointGraceMs;
    const readiness = await waitReady(
      process,
      launchOptions.socketPath,
      real ? endpointWaitMs : startupTimeoutMs,
      real,
    );
    if (readiness === "no-endpoint") {
      if (launchOptions.automationEndpoint) throw new AutomationEndpointTimeoutError(endpointWaitMs);
      return {
        sessionId: `engine-${process.pid}`,
        socketPath: launchOptions.socketPath,
        pid: process.pid,
        client: noEndpointClient(launchOptions.automationEndpoint === false ? null : endpointWaitMs),
        removedExtensionData: [],
        cdp,
        exited: process.exited,
        async close(): Promise<void> {
          await stopProcess(process, stopGraceMs);
          await removeSocket(launchOptions.socketPath);
        },
      };
    }
    const { client, launched } = await handshake(launchOptions.socketPath, {
      deviceConfig: launchOptions.deviceConfig,
      proxy,
      userDataDir: launchOptions.userDataDir,
      ...(launchOptions.formFill === false ? { formFill: false } : {}),
    });

    return {
      sessionId: launched.sessionId,
      socketPath: launchOptions.socketPath,
      pid: process.pid,
      client,
      removedExtensionData: launched.removedExtensionData ?? [],
      cdp,
      exited: process.exited,
      ...(launched.cookieImport ? { cookieImport: launched.cookieImport } : {}),
      async close(): Promise<void> {
        const closed = real && (await closeWindows(client, process));
        await client.close();
        if (!closed) await stopProcess(process, stopGraceMs);
        await removeSocket(launchOptions.socketPath);
      },
    };
  }

  // The engine's close method shuts the windows as a person does, so the browser
  // writes its cookies and session before it exits. A SIGTERM alone exits at once
  // and loses the cookies of the last 30 s. macOS keeps the
  // app running with no window, so there the signal stops it. True when the
  // engine exited.
  async function closeWindows(client: EngineClient, process: EngineProcessHandle): Promise<boolean> {
    if (globalThis.process.platform === "darwin") return false;
    const asked = await client.call("close", {}).then(
      () => true,
      (error: unknown) => {
        globalThis.process.stderr.write(`engine ${process.pid} refused close, stopping it by signal: ${(error as Error).message}\n`);
        return false;
      },
    );
    return asked && (await exitsWithin(process, windowCloseGraceMs));
  }

  // Connect and send launch. The engine answers a second client with "busy" and
  // closes it, so a refused connection is tried again a few times.
  async function handshake(
    socketPath: string,
    params: EngineParams<"launch">,
  ): Promise<{ client: EngineClient; launched: EngineResult<"launch"> }> {
    for (let attempt = 1; ; attempt += 1) {
      const client = await connect(socketPath);
      try {
        return { client, launched: await client.call("launch", params) };
      } catch (error) {
        await client.close();
        if (attempt >= HANDSHAKE_ATTEMPTS || !isRefusedConnection(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, HANDSHAKE_RETRY_MS));
      }
    }
  }

  // end runs once the relay is closed: on a failed launch, on close and on exit.
  async function launchThroughRelay(
    launchOptions: EngineLaunchOptions,
    relay: ProxyRelay,
    end: () => void,
  ): Promise<EngineProcess> {
    const shutdown = async (): Promise<void> => {
      try {
        await relay.close();
      } finally {
        end();
      }
    };
    let engine: EngineProcess;
    try {
      engine = await launchEngine(launchOptions, relay.proxy);
    } catch (error) {
      await shutdown();
      throw error;
    }
    void engine.exited.then(shutdown);
    return {
      ...engine,
      async close(): Promise<void> {
        try {
          await engine.close();
        } finally {
          await shutdown();
        }
      },
    };
  }

  return {
    async launch(launchOptions: EngineLaunchOptions): Promise<EngineProcess> {
      const manager = launchOptions.leaseManager;
      if (manager && launchOptions.headless) {
        manager.stop();
        throw new Error("a headless launch runs with no proxy, so it takes no lease manager");
      }
      if (launchOptions.headless) return launchEngine(launchOptions, null);
      if (manager) {
        let relay: ProxyRelay;
        try {
          relay = await startLeaseRelay(manager);
        } catch (error) {
          manager.stop();
          throw error;
        }
        return launchThroughRelay(launchOptions, relay, () => manager.stop());
      }
      const upstream = launchOptions.proxy;
      if (!upstream || !relayRequired(upstream)) return launchEngine(launchOptions, upstream);
      return launchThroughRelay(launchOptions, await startRelay(upstream), () => {});
    },
  };
}

// The pipe of a command that asked for one. It closes when the engine exits,
// for every cause.
function cdpPipeOf(process: EngineProcessHandle, command: EngineCommand): CdpPipe | null {
  if (!command.cdpPipe) return null;
  if (!process.cdpStreams) throw new Error(`engine ${process.pid} was spawned with no DevTools pipe streams`);
  const pipe = new CdpPipe(process.cdpStreams);
  void process.exited.then(() => pipe.close());
  return pipe;
}

// Resolve "ready" when the socket answers, or throw if the process exits first.
// With allowNoEndpoint, a live process whose socket never answers resolves
// "no-endpoint" instead of a timeout error.
async function waitReady(
  process: EngineProcessHandle,
  socketPath: string,
  timeoutMs: number,
  allowNoEndpoint: boolean,
): Promise<"ready" | "no-endpoint"> {
  const socket = waitForSocket(socketPath, timeoutMs).then(
    () => "ready" as const,
    (error: unknown) => {
      if (allowNoEndpoint) return "no-endpoint" as const;
      throw error;
    },
  );
  const outcome = await Promise.race([socket, process.exited.then(() => "exited" as const)]);
  if (outcome === "exited") {
    const exit = await process.exited;
    const cause = exit.error ? ` (${exit.error.message})` : "";
    throw new Error(`engine exited before its socket was ready: code ${exit.code} signal ${exit.signal}${cause}`);
  }
  return outcome;
}

// The wait for an engine known to have no endpoint: long enough to see one that
// exits at its start, for example with no display.
const EARLY_EXIT_MS = 2_000;
const HANDSHAKE_ATTEMPTS = 3;
// The default of windowCloseGraceMs.
const WINDOW_CLOSE_GRACE_MS = 5_000;
const HANDSHAKE_RETRY_MS = 100;

// The engine refused this connection: a "busy" frame, or a socket it closed
// before or while the launch request went out.
function isRefusedConnection(error: unknown): boolean {
  if (error instanceof EngineCallError) return error.code === "busy";
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EPIPE" || code === "ECONNRESET" || error.message === "engine socket closed";
}

// The display stops after the engine exits for any cause, and exited resolves
// only after that, so no compositor or run folder outlives the session.
function withHiddenDisplay(engine: EngineProcess, display: HiddenDisplay): EngineProcess {
  const exited = engine.exited.then((exit) =>
    display.stop().then(
      () => exit,
      (error: unknown) => ({
        ...exit,
        error: new Error(`the hidden display did not stop cleanly: ${(error as Error).message}`, { cause: error }),
      }),
    ),
  );
  return {
    ...engine,
    exited,
    async close(): Promise<void> {
      try {
        await engine.close();
      } finally {
        await display.stop();
      }
    },
  };
}

// The client of an engine build that has no automation endpoint. The browser
// window works; every automation call fails with this error. waitedMs is null for
// a build known to have none, else the wait that ended with no socket.
function noEndpointClient(waitedMs: number | null): EngineClient {
  const reason =
    waitedMs === null
      ? "this engine build has no automation endpoint"
      : `the engine opened no automation endpoint within ${waitedMs / 1000} s, and no engine.json says whether this build has one`;
  return {
    call: () =>
      Promise.reject(
        new EngineCallError(
          NO_AUTOMATION_ENDPOINT_CODE,
          `${reason}, so the profile runs as a plain browser`,
        ),
      ),
    close: () => Promise.resolve(),
  };
}

function removeSocket(socketPath: string): Promise<void> {
  if (socketPath.startsWith("\\\\.\\pipe\\") || socketPath.startsWith("\\\\?\\pipe\\")) {
    return Promise.resolve();
  }
  return rm(socketPath, { force: true });
}
