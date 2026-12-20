// A typed client for the engine socket. A package test, or the core service,
// opens a connection and calls a method by name with the right params, and gets
// the typed result back. An error response rejects with an EngineRpcError.
// fakePersonInput, fakeLoadedExtensions, fakeExtensionPermissionRequest,
// fakeOpenExtensionWindow, fakeExtensionPolicy, fakeDesktopPresence,
// fakeProxyRoutes, fakeProxyRouteOf, fakeTabFetch, fakeTabProxyMenu, fakeOneWindow,
// fakeWindowClose, fakeTabClose, fakeBarInput, fakeShowMain and fakeExiting send the test-only
// requests of the same names.

import net from "node:net";
import {
  FAKE_PERSON_INPUT_METHOD,
  IPC_LINE_DELIMITER,
  type EngineMethod,
  type EngineParams,
  type EngineResponse,
  type EngineResult,
  type FakePersonInputParams,
  type FakePersonInputResult,
  type LoadedExtension,
  type Ok,
  type TabId,
  type WindowBounds,
  type WindowShowState,
} from "@antidetect/contracts";
import { FAKE_DESKTOP_PRESENCE_METHOD, type DesktopPresenceRecord } from "./desktopPresence.ts";
import { EngineRpcError } from "./errors.ts";
import {
  FAKE_EXTENSION_PERMISSION_REQUEST_METHOD,
  FAKE_OPEN_EXTENSION_WINDOW_METHOD,
  type PermissionRequest,
} from "./extensionAutomation.ts";
import { FAKE_EXTENSION_POLICY_METHOD, type ExtensionPolicyRecord } from "./extensionPolicy.ts";
import { FAKE_LOADED_EXTENSIONS_METHOD } from "./loadedExtensions.ts";
import { FAKE_ONE_WINDOW_METHOD, type OneWindowRecord } from "./oneWindow.ts";
import {
  FAKE_BAR_INPUT_METHOD,
  FAKE_EXITING_METHOD,
  FAKE_SHOW_MAIN_METHOD,
  FAKE_TAB_CLOSE_METHOD,
  FAKE_WINDOW_CLOSE_METHOD,
} from "./profileBarKeys.ts";
import { FAKE_PROXY_ROUTE_OF_METHOD, FAKE_PROXY_ROUTES_METHOD, type ProxyRoutesRecord, type TakenRoute } from "./proxyRoutes.ts";
import { FAKE_TAB_FETCH_METHOD, type TabFetchResult } from "./routedFetch.ts";
import { FAKE_TAB_PROXY_MENU_METHOD } from "./tabProxyRequests.ts";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

export interface EngineClient {
  call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>>;
  close(): Promise<void>;
}

interface Connection {
  request(method: string, params: unknown): Promise<unknown>;
  close(): Promise<void>;
}

async function openConnection(socketPath: string): Promise<Connection> {
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const candidate = net.createConnection(socketPath);
    candidate.once("connect", () => resolve(candidate));
    candidate.once("error", reject);
  });
  socket.setEncoding("utf8");

  const pending = new Map<number, Pending>();
  let nextId = 1;
  let buffer = "";

  socket.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf(IPC_LINE_DELIMITER);
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim() !== "") handleResponse(line);
      index = buffer.indexOf(IPC_LINE_DELIMITER);
    }
  });

  function handleResponse(line: string): void {
    const response = JSON.parse(line) as EngineResponse;
    const waiter = pending.get(response.id);
    if (!waiter) return;
    pending.delete(response.id);
    if (response.ok) {
      waiter.resolve(response.result);
    } else {
      waiter.reject(new EngineRpcError(response.error.code, response.error.message));
    }
  }

  return {
    request(method: string, params: unknown): Promise<unknown> {
      const id = nextId++;
      return new Promise<unknown>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.write(JSON.stringify({ id, method, params }) + IPC_LINE_DELIMITER);
      });
    },
    close(): Promise<void> {
      return new Promise<void>((resolve) => {
        socket.end(() => resolve());
      });
    },
  };
}

export async function connectEngineClient(socketPath: string): Promise<EngineClient> {
  const connection = await openConnection(socketPath);
  return {
    call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
      return connection.request(method, params) as Promise<EngineResult<M>>;
    },
    close: () => connection.close(),
  };
}

// One test-only request on a connection of its own, so the connections of
// the caller keep their state.
async function fakeRequest(socketPath: string, method: string, params: unknown): Promise<unknown> {
  const connection = await openConnection(socketPath);
  try {
    return await connection.request(method, params);
  } finally {
    await connection.close();
  }
}

// Appends person input to the ring of a capturing fake engine. The capture
// owner keeps its connection.
export async function fakePersonInput(socketPath: string, events: FakePersonInputParams["events"]): Promise<FakePersonInputResult> {
  return (await fakeRequest(socketPath, FAKE_PERSON_INPUT_METHOD, { events })) as FakePersonInputResult;
}

// The extensions that a fake engine holds, from its launch folders and from
// each loadExtensions answer.
export async function fakeLoadedExtensions(socketPath: string): Promise<LoadedExtension[]> {
  const result = (await fakeRequest(socketPath, FAKE_LOADED_EXTENSIONS_METHOD, {})) as { extensions: LoadedExtension[] };
  return result.extensions;
}

// A loaded extension calls chrome.permissions.request. The answer names the
// open prompt.
export async function fakeExtensionPermissionRequest(
  socketPath: string,
  extension: string,
  request: PermissionRequest,
): Promise<{ id: string }> {
  return (await fakeRequest(socketPath, FAKE_EXTENSION_PERMISSION_REQUEST_METHOD, { extension, ...request })) as { id: string };
}

// An extension opens a window on a chrome-extension:// URL.
export async function fakeOpenExtensionWindow(socketPath: string, url: string): Promise<TabId> {
  const result = (await fakeRequest(socketPath, FAKE_OPEN_EXTENSION_WINDOW_METHOD, { url })) as { tab: TabId };
  return result.tab;
}

// The policy file that the fake engine read at its start and each setExtensionPolicy call.
export async function fakeExtensionPolicy(socketPath: string): Promise<ExtensionPolicyRecord> {
  return (await fakeRequest(socketPath, FAKE_EXTENSION_POLICY_METHOD, {})) as ExtensionPolicyRecord;
}

// The route tables that the fake engine took, the rule of each tab and the route of each page request.
export async function fakeProxyRoutes(socketPath: string): Promise<ProxyRoutesRecord> {
  return (await fakeRequest(socketPath, FAKE_PROXY_ROUTES_METHOD, {})) as ProxyRoutesRecord;
}

// The route that a request of the tab to the URL takes. It sends nothing.
export async function fakeProxyRouteOf(socketPath: string, tab: TabId, url: string): Promise<TakenRoute> {
  return (await fakeRequest(socketPath, FAKE_PROXY_ROUTE_OF_METHOD, { tab, url })) as TakenRoute;
}

// A real GET of an http URL from the tab, through the relay port of its route.
export async function fakeTabFetch(socketPath: string, tab: TabId, url: string): Promise<TabFetchResult> {
  return (await fakeRequest(socketPath, FAKE_TAB_FETCH_METHOD, { tab, url })) as TabFetchResult;
}

// A person clicks "Proxy for this tab" in the tab menu.
export async function fakeTabProxyMenu(socketPath: string, tab: TabId, activationToken?: string): Promise<void> {
  await fakeRequest(socketPath, FAKE_TAB_PROXY_MENU_METHOD, { tab, ...(activationToken === undefined ? {} : { activationToken }) });
}

// Whether the fake engine is on the desktop, and each setDesktopPresence call.
export async function fakeDesktopPresence(socketPath: string): Promise<DesktopPresenceRecord> {
  return (await fakeRequest(socketPath, FAKE_DESKTOP_PRESENCE_METHOD, {})) as DesktopPresenceRecord;
}

// The one-window state of the fake engine and each setOneWindow call.
export async function fakeOneWindow(socketPath: string): Promise<OneWindowRecord> {
  return (await fakeRequest(socketPath, FAKE_ONE_WINDOW_METHOD, {})) as OneWindowRecord;
}

// The person presses the close button of the window, by default the window of the default tab.
// The only normal window stays and reports windowClose. Any other window closes.
// olderEngine acts as an engine before the last-window rule: any normal window stays and reports
// windowClose without lastWindow.
export async function fakeWindowClose(socketPath: string, window?: string, options: { olderEngine?: boolean } = {}): Promise<Ok> {
  const params = { ...(window === undefined ? {} : { window }), ...(options.olderEngine ? { olderEngine: true } : {}) };
  return (await fakeRequest(socketPath, FAKE_WINDOW_CLOSE_METHOD, params)) as Ok;
}

// The person closes a tab by its cross. The last tab of the only normal window leaves a new tab
// page and reports windowClose. The last tab of any other window closes that window.
export async function fakeTabClose(socketPath: string, tab: TabId): Promise<Ok> {
  return (await fakeRequest(socketPath, FAKE_TAB_CLOSE_METHOD, { tab })) as Ok;
}

function withToken(activationToken: string | undefined): { activationToken?: string } {
  return activationToken === undefined ? {} : { activationToken };
}

// The person presses the mouse in the bar view or its bubble.
export async function fakeBarInput(socketPath: string, activationToken?: string): Promise<Ok> {
  return (await fakeRequest(socketPath, FAKE_BAR_INPUT_METHOD, withToken(activationToken))) as Ok;
}

// The bar page asks for the home screen.
export async function fakeShowMain(socketPath: string, activationToken?: string): Promise<Ok> {
  return (await fakeRequest(socketPath, FAKE_SHOW_MAIN_METHOD, withToken(activationToken))) as Ok;
}

// The person chooses Exit of the browser menu: the exiting event, then the process ends with code 0.
export async function fakeExiting(socketPath: string, restoredBounds: WindowBounds, state: WindowShowState): Promise<Ok> {
  return (await fakeRequest(socketPath, FAKE_EXITING_METHOD, { restoredBounds, state })) as Ok;
}
