import { afterEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { PassThrough } from "node:stream";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { createEngineHost, type EngineProcess } from "../src/engineHost.ts";
import { AutomationEndpointTimeoutError, EngineCallError, ExtensionPathError } from "../src/errors.ts";
import type { EngineClient } from "../src/ipcClient.ts";
import { AutomationClient } from "../src/automationClient.ts";
import { CdpPipe } from "../src/cdpPipe.ts";
import { RecordingInjector } from "../src/input/recordingInjector.ts";
import type { EngineCommand } from "../src/engineCommand.ts";
import type { EngineExit, ProcessSpawner } from "../src/processSpawner.ts";
import type { ProxyConfig } from "@antidetect/contracts";
import type { LeaseManager, ProxyRelay } from "@antidetect/proxy";

const REAL_ENGINE = "/opt/engine/chrome";

// The host spawns the reference fake engine as a real child process, waits for
// its socket, connects and sends the IPC launch. This proves the whole launch
// path, not just the in-process transport.
describe("EngineHost spawning the fake engine", () => {
  let dir: string;
  let proc: EngineProcess | undefined;

  afterEach(async () => {
    if (proc) await proc.close();
    proc = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("launches a process, connects and drives it over IPC", { timeout: 25_000 }, async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const socketPath = join(dir, "engine.sock");
    const userDataDir = join(dir, "profile");

    const host = createEngineHost({ startupTimeoutMs: 20_000 });
    proc = await host.launch({
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir,
      socketPath,
      googleServices: false,
      hideExtensions: false,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
    });

    expect(proc.sessionId).toMatch(/^fake-session-/);
    expect(proc.pid).toBeGreaterThan(0);
    // The host creates the isolated user-data-dir before it spawns the engine.
    expect(existsSync(userDataDir)).toBe(true);

    const automation = new AutomationClient(proc.client, new RecordingInjector());
    expect((await automation.navigate("https://example.com")).url).toBe("https://example.com");
    expect((await automation.readFingerprint()).timezone).toBe("America/New_York");
    expect(proc.removedExtensionData).toEqual([]);
  });

  it("passes the extension switches, and the fake engine echoes the cleared ids (R12)", { timeout: 25_000 }, async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const ids = ["aaaabbbbccccddddeeeeffffgggghhhh", "ppppoooonnnnmmmmllllkkkkjjjjiiii"];
    const host = createEngineHost({ startupTimeoutMs: 20_000 });
    proc = await host.launch({
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
      socketPath: join(dir, "engine.sock"),
      googleServices: false,
      hideExtensions: true,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
      extensions: [join(dir, "extensions", ids[0]!, "1.0.0")],
      removeExtensionData: ids,
    });
    expect(proc.removedExtensionData).toEqual(ids);
  });
});

describe("EngineHost refuses an extension folder with a comma (R1)", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  for (const enginePath of [undefined, "/opt/engine/chrome"]) {
    it(`fails before spawn with the ${enginePath ? "real" : "fake"} engine and names the path`, async () => {
      dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
      const { spawner, spawned } = silentEngine();
      const host = createEngineHost({ ...(enginePath ? { enginePath } : {}), spawner, endpointGraceMs: 50 });
      const bad = join(dir, "lib,rary", "aaaabbbbccccddddeeeeffffgggghhhh", "1.0.0");
      const launch = host.launch({
        deviceConfig: sampleDesktopConfig(),
        proxy: null,
        userDataDir: join(dir, "profile"),
        socketPath: join(dir, "engine.sock"),
        googleServices: true,
        hideExtensions: true,
        window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
        extensions: [bad],
      });
      await expect(launch).rejects.toBeInstanceOf(ExtensionPathError);
      await expect(launch).rejects.toThrow(bad);
      expect(spawned).toEqual([]);
      expect(existsSync(join(dir, "profile"))).toBe(false);
    });
  }
});

// A process double for a real engine build with no automation endpoint: it
// stays up until killed and never opens the socket.
function silentEngine(exitAtOnce = false) {
  let finish: (exit: EngineExit) => void = () => {};
  const exited = new Promise<EngineExit>((resolve) => {
    finish = resolve;
  });
  if (exitAtOnce) finish({ code: 21, signal: null });
  const spawned: EngineCommand[] = [];
  const spawner: ProcessSpawner = {
    spawn(command) {
      spawned.push(command);
      return { pid: 4242, exited, kill: () => finish({ code: null, signal: "SIGTERM" }) };
    },
  };
  return { spawner, spawned };
}

describe("EngineHost with a real engine that has no automation endpoint", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  function launchOptions() {
    return {
      enginePath: REAL_ENGINE,
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
      socketPath: join(dir, "engine.sock"),
      googleServices: true,
      hideExtensions: true,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
    };
  }

  it("runs the browser as a plain window and refuses automation calls", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, spawned } = silentEngine();
    const host = createEngineHost({
      engineArgs: ["--no-sandbox"],
      spawner,
      endpointGraceMs: 100,
    });
    const proc = await host.launch(launchOptions());

    expect(proc.pid).toBe(4242);
    expect(proc.removedExtensionData).toEqual([]);
    expect(spawned[0]!.args).toContain("--no-sandbox");
    await expect(proc.client.call("readFingerprint", {})).rejects.toMatchObject({
      code: "NO_AUTOMATION_ENDPOINT",
    });
    await proc.close();
    expect((await proc.exited).signal).toBe("SIGTERM");
  });

  it("fails the launch and stops the browser when an engine with the endpoint does not open it in time", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, signals, exited } = slowEngine(10);
    const host = createEngineHost({ spawner, endpointGraceMs: 100 });
    const launch = host.launch({ ...launchOptions(), automationEndpoint: true });
    await expect(launch).rejects.toBeInstanceOf(AutomationEndpointTimeoutError);
    await expect(launch).rejects.toThrow(/did not open its automation endpoint within 0\.1 s/);
    expect(signals).toEqual(["SIGTERM"]);
    await exited;
  });

  it("does not sit out the full wait for an engine known to have no endpoint", { timeout: 10_000 }, async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner } = silentEngine();
    const proc = await createEngineHost({ spawner }).launch({ ...launchOptions(), automationEndpoint: false });
    await expect(proc.client.call("readFingerprint", {})).rejects.toMatchObject({
      code: "NO_AUTOMATION_ENDPOINT",
      message: expect.stringMatching(/^this engine build has no automation endpoint/),
    });
    await proc.close();
  });

  it("names the wait when nothing says whether the build has the endpoint", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner } = silentEngine();
    const proc = await createEngineHost({ spawner, endpointGraceMs: 100 }).launch(launchOptions());
    await expect(proc.client.call("readFingerprint", {})).rejects.toMatchObject({
      code: "NO_AUTOMATION_ENDPOINT",
      message: expect.stringMatching(/opened no automation endpoint within 0\.1 s/),
    });
    await proc.close();
  });

  it("fails the launch when the engine exits at once", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner } = silentEngine(true);
    const host = createEngineHost({ spawner, endpointGraceMs: 100 });
    await expect(host.launch(launchOptions())).rejects.toThrow(/engine exited before its socket was ready: code 21/);
  });

  // A browser that takes a while to exit after SIGTERM, as Chrome does while it
  // writes its profile. signals records each kill.
  function slowEngine(exitAfterTermMs: number | null) {
    let finish: (exit: EngineExit) => void = () => {};
    const exited = new Promise<EngineExit>((resolve) => (finish = resolve));
    const signals: string[] = [];
    const spawner: ProcessSpawner = {
      spawn: () => ({
        pid: 4343,
        exited,
        kill(signal = "SIGTERM") {
          signals.push(signal);
          if (signal === "SIGKILL") finish({ code: null, signal: "SIGKILL" });
          else if (exitAfterTermMs !== null) setTimeout(() => finish({ code: 0, signal: null }), exitAfterTermMs);
        },
      }),
    };
    return { spawner, signals, exited, exit: () => finish({ code: 0, signal: null }) };
  }

  it("resolves close only after the browser has exited", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, signals, exited } = slowEngine(80);
    const host = createEngineHost({ spawner, endpointGraceMs: 50 });
    const proc = await host.launch(launchOptions());
    let gone = false;
    void exited.then(() => (gone = true));
    await proc.close();
    expect(gone).toBe(true);
    expect(signals).toEqual(["SIGTERM"]);
  });

  // A listening socket at the launch path, so the readiness probe passes. The
  // handshake itself goes through the injected connector.
  async function listenAt(path: string): Promise<() => Promise<void>> {
    const server = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => server.listen(path, resolve));
    return () => new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // A connector whose first `refusals` clients fail the launch call with err.
  function connector(refusals: number, err: () => Error) {
    let made = 0;
    const closed: number[] = [];
    const connect = async (): Promise<EngineClient> => {
      const index = (made += 1);
      return {
        call: (method: string) =>
          index <= refusals
            ? Promise.reject(err())
            : Promise.resolve(method === "launch" ? { sessionId: `s-${index}` } : {}),
        close: async () => {
          closed.push(index);
        },
      } as EngineClient;
    };
    return { connect, made: () => made, closed };
  }

  it("retries a handshake the engine refused, and closes each refused client", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const stopServer = await listenAt(join(dir, "engine.sock"));
    const { spawner } = slowEngine(10);
    const refused = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    const conn = connector(2, () => refused);
    const host = createEngineHost({
      spawner,
      endpointGraceMs: 2000,
      windowCloseGraceMs: 10,
      connect: conn.connect,
    });
    const proc = await host.launch(launchOptions());
    expect(proc.sessionId).toBe("s-3");
    expect(conn.closed).toEqual([1, 2]);
    await proc.close();
    await stopServer();
  });

  it("sends formFill false in the launch message, and no field when the option is on", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const sent: unknown[] = [];
    const connect = async (): Promise<EngineClient> =>
      ({
        call: async (method: string, params: unknown) => {
          if (method === "launch") sent.push(params);
          return method === "launch" ? { sessionId: "s-1" } : {};
        },
        close: async () => {},
      }) as EngineClient;
    for (const formFill of [false, true, undefined]) {
      // close removes the socket file, so each launch gets a new listener.
      const stopServer = await listenAt(join(dir, "engine.sock"));
      const host = createEngineHost({ spawner: slowEngine(10).spawner, endpointGraceMs: 2000, windowCloseGraceMs: 10, connect });
      await (await host.launch({ ...launchOptions(), ...(formFill === undefined ? {} : { formFill }) })).close();
      await stopServer();
    }
    expect(sent.map((params) => (params as { formFill?: boolean }).formFill)).toEqual([false, undefined, undefined]);
  });

  it("asks the engine to close its windows before any signal, so it writes its cookies", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const stopServer = await listenAt(join(dir, "engine.sock"));
    const { spawner, signals, exit } = slowEngine(10);
    const calls: string[] = [];
    const connect = async (): Promise<EngineClient> =>
      ({
        call: async (method: string) => {
          calls.push(method);
          if (method === "close") setTimeout(exit, 20);
          return method === "launch" ? { sessionId: "s-1" } : {};
        },
        close: async () => {},
      }) as EngineClient;
    const host = createEngineHost({ spawner, endpointGraceMs: 2000, connect });
    const proc = await host.launch(launchOptions());
    await proc.close();
    expect(calls).toEqual(["launch", "close"]);
    expect(signals).toEqual(process.platform === "darwin" ? ["SIGTERM"] : []);
    await stopServer();
  });

  // A cold first launch can take several seconds under load: the default
  // grace must not turn it into a plain browser.
  it("waits past a slow cold start for the socket of a real engine", { timeout: 15_000 }, async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    let stopServer: () => Promise<void> = async () => {};
    setTimeout(() => {
      void listenAt(join(dir, "engine.sock")).then((stop) => (stopServer = stop));
    }, 3_500);
    const { spawner } = slowEngine(10);
    const conn = connector(0, () => new Error("no refusal expected"));
    const host = createEngineHost({ spawner, connect: conn.connect });
    const proc = await host.launch(launchOptions());
    expect(proc.sessionId).toBe("s-1");
    await proc.close();
    await stopServer();
  });

  it("stops the browser when the handshake fails for good", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const stopServer = await listenAt(join(dir, "engine.sock"));
    const { spawner, signals, exited } = slowEngine(10);
    const conn = connector(9, () => new EngineCallError("config_mismatch", "the config differs"));
    const host = createEngineHost({ spawner, endpointGraceMs: 2000, connect: conn.connect });
    await expect(host.launch(launchOptions())).rejects.toThrow(/the config differs/);
    expect(conn.made()).toBe(1);
    expect(signals).toEqual(["SIGTERM"]);
    await exited;
    await stopServer();
  });

  it("sends SIGKILL when the browser outlasts the stop grace period", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, signals } = slowEngine(null);
    const host = createEngineHost({ spawner, endpointGraceMs: 50, stopGraceMs: 60 });
    const proc = await host.launch(launchOptions());
    await proc.close();
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect((await proc.exited).signal).toBe("SIGKILL");
  });
});

describe("EngineHost with an authenticated proxy", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  function relayDouble() {
    const calls: { started: ProxyConfig[]; closed: number } = { started: [], closed: 0 };
    const startRelay = async (upstream: ProxyConfig): Promise<ProxyRelay> => {
      calls.started.push(upstream);
      return {
        endpoint: { host: "127.0.0.1", port: 40123 },
        proxy: { type: "HTTP", host: "127.0.0.1", port: 40123 },
        close: async () => {
          calls.closed += 1;
        },
      };
    };
    return { calls, startRelay };
  }

  function launchOptions(proxy: ProxyConfig) {
    return {
      enginePath: REAL_ENGINE,
      deviceConfig: sampleDesktopConfig(),
      proxy,
      userDataDir: join(dir, "profile"),
      socketPath: join(dir, "engine.sock"),
      googleServices: true,
      hideExtensions: false,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
    };
  }

  const authenticated: ProxyConfig = { type: "SOCKS5", host: "proxy.example", port: 1080, username: "u1", password: "p1" };

  it("starts the relay first, points the engine at it, and stops it on close", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, spawned } = silentEngine();
    const { calls, startRelay } = relayDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50, startRelay });

    const proc = await host.launch(launchOptions(authenticated));
    expect(calls.started).toEqual([authenticated]);
    const args = spawned[0]!.args;
    expect(args).toContain("--proxy-server=http://127.0.0.1:40123");
    expect(args).toContain("--proxy-bypass-list=<-loopback>");
    expect(args).toContain("--webrtc-ip-handling-policy=disable_non_proxied_udp");
    // The user-data-dir has a random suffix that can hold "u1" or "p1".
    const credentialArgs = args.filter((arg) => !arg.startsWith("--user-data-dir="));
    expect(credentialArgs.join(" ")).not.toMatch(/proxy\.example|u1|p1/);

    await proc.close();
    expect(calls.closed).toBeGreaterThanOrEqual(1);
  });

  it("stops the relay when the browser exits by itself", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    let exitBrowser: () => void = () => {};
    const exited = new Promise<EngineExit>((resolve) => (exitBrowser = () => resolve({ code: 0, signal: null })));
    const spawner: ProcessSpawner = { spawn: () => ({ pid: 77, exited, kill: () => exitBrowser() }) };
    const { calls, startRelay } = relayDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50, startRelay });

    const proc = await host.launch(launchOptions(authenticated));
    expect(calls.closed).toBe(0);
    exitBrowser();
    await proc.exited;
    await Promise.resolve();
    expect(calls.closed).toBe(1);
  });

  it("stops the relay when the launch fails", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner } = silentEngine(true);
    const { calls, startRelay } = relayDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50, startRelay });
    await expect(host.launch(launchOptions(authenticated))).rejects.toThrow(/engine exited/);
    expect(calls.closed).toBe(1);
  });

  it("starts no relay for a proxy without credentials", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, spawned } = silentEngine();
    const { calls, startRelay } = relayDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50, startRelay });

    const proc = await host.launch(launchOptions({ type: "HTTP", host: "proxy.example", port: 3128 }));
    expect(calls.started).toEqual([]);
    expect(spawned[0]!.args).toContain("--proxy-server=http://proxy.example:3128");
    await proc.close();
  });
});

describe("EngineHost with a lease manager", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  function managerDouble(): { manager: LeaseManager; stops: () => number } {
    let stops = 0;
    const manager = {
      source: { kind: "provider", name: "iproyal" },
      current: () => null,
      stop: () => {
        stops += 1;
      },
    } as unknown as LeaseManager;
    return { manager, stops: () => stops };
  }

  function leaseRelayDouble() {
    const calls: { started: LeaseManager[]; closed: number } = { started: [], closed: 0 };
    const startLeaseRelay = async (manager: LeaseManager): Promise<ProxyRelay> => {
      calls.started.push(manager);
      return {
        endpoint: { host: "127.0.0.1", port: 40999 },
        proxy: { type: "HTTP", host: "127.0.0.1", port: 40999 },
        close: async () => {
          calls.closed += 1;
        },
      };
    };
    return { calls, startLeaseRelay };
  }

  function launchOptions(leaseManager: LeaseManager) {
    return {
      enginePath: REAL_ENGINE,
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
      socketPath: join(dir, "engine.sock"),
      googleServices: false,
      hideExtensions: true,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
      leaseManager,
    };
  }

  it("starts the relay with the manager, points the engine at it, and stops both on close", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, spawned } = silentEngine();
    const { calls, startLeaseRelay } = leaseRelayDouble();
    const { manager, stops } = managerDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50, startLeaseRelay });

    const proc = await host.launch(launchOptions(manager));
    expect(calls.started).toEqual([manager]);
    expect(spawned[0]!.args).toContain("--proxy-server=http://127.0.0.1:40999");
    expect(stops()).toBe(0);

    await proc.close();
    expect(calls.closed).toBeGreaterThanOrEqual(1);
    expect(stops()).toBeGreaterThanOrEqual(1);
  });

  it("stops the relay and the manager when the browser exits by itself", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    let exitBrowser: () => void = () => {};
    const exited = new Promise<EngineExit>((resolve) => (exitBrowser = () => resolve({ code: 0, signal: null })));
    const spawner: ProcessSpawner = { spawn: () => ({ pid: 78, exited, kill: () => exitBrowser() }) };
    const { calls, startLeaseRelay } = leaseRelayDouble();
    const { manager, stops } = managerDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50, startLeaseRelay });

    await host.launch(launchOptions(manager));
    exitBrowser();
    await exited;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.closed).toBe(1);
    expect(stops()).toBe(1);
  });

  it("stops the relay and the manager when the launch fails", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner } = silentEngine(true);
    const { calls, startLeaseRelay } = leaseRelayDouble();
    const { manager, stops } = managerDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50, startLeaseRelay });
    await expect(host.launch(launchOptions(manager))).rejects.toThrow(/engine exited/);
    expect(calls.closed).toBe(1);
    expect(stops()).toBe(1);
  });

  it("stops the manager when the relay does not start", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, spawned } = silentEngine();
    const { manager, stops } = managerDouble();
    const host = createEngineHost({
      spawner,
      endpointGraceMs: 50,
      startLeaseRelay: () => Promise.reject(new Error("port in use")),
    });
    await expect(host.launch(launchOptions(manager))).rejects.toThrow(/port in use/);
    expect(stops()).toBe(1);
    expect(spawned).toEqual([]);
  });

  it("starts a real relay on the manager by default", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const { spawner, spawned } = silentEngine();
    const { manager } = managerDouble();
    const host = createEngineHost({ spawner, endpointGraceMs: 50 });
    const proc = await host.launch(launchOptions(manager));
    expect(spawned[0]!.args.join(" ")).toMatch(/--proxy-server=http:\/\/127\.0\.0\.1:\d+/);
    await proc.close();
  });
});

// A real engine double with no automation endpoint. withStreams gives a pipe
// command its fd 3 and fd 4 streams, as childProcessSpawner does.
function pipeEngine(withStreams = true) {
  let finish: (exit: EngineExit) => void = () => {};
  const exited = new Promise<EngineExit>((resolve) => (finish = resolve));
  const spawned: EngineCommand[] = [];
  const fromEngine = new PassThrough();
  const toEngine = new PassThrough();
  const spawner: ProcessSpawner = {
    spawn(command) {
      spawned.push(command);
      const streams = withStreams && command.cdpPipe ? { cdpStreams: { toEngine, fromEngine } } : {};
      return { pid: 4545, exited, kill: () => finish({ code: null, signal: "SIGTERM" }), ...streams };
    },
  };
  return { spawner, spawned, fromEngine, toEngine, exit: (exit: EngineExit) => finish(exit) };
}

describe("EngineHost and the DevTools pipe (automation-port D2, D12)", () => {
  let dir: string;

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  function launchOptions(cdp?: boolean) {
    return {
      deviceConfig: sampleDesktopConfig(),
      proxy: null,
      userDataDir: join(dir, "profile"),
      socketPath: join(dir, "engine.sock"),
      googleServices: true,
      hideExtensions: false,
      window: { title: "test", color: "#2563EB", size: null, linuxClass: null },
      ...(cdp === undefined ? {} : { cdp }),
    };
  }

  it("gives a real launch with cdp a CdpPipe over the spawned streams", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const engine = pipeEngine();
    const host = createEngineHost({ spawner: engine.spawner, endpointGraceMs: 50 });
    const proc = await host.launch({ ...launchOptions(true), enginePath: "/opt/engine/chrome" });
    expect(engine.spawned[0]!.cdpPipe).toBe(true);
    expect(engine.spawned[0]!.args).toContain("--remote-debugging-pipe");
    expect(proc.cdp).toBeInstanceOf(CdpPipe);
    const replies: string[] = [];
    proc.cdp!.onMessage((message) => replies.push(message));
    proc.cdp!.send('{"id":1,"method":"Browser.getVersion"}');
    expect(engine.toEngine.read().toString()).toBe('{"id":1,"method":"Browser.getVersion"}\0');
    engine.fromEngine.write('{"id":1,"result":{}}\0');
    await new Promise((resolve) => setImmediate(resolve));
    expect(replies).toEqual(['{"id":1,"result":{}}']);
    await proc.close();
  });

  it("closes the pipe when the engine exits", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const engine = pipeEngine();
    const host = createEngineHost({ spawner: engine.spawner, endpointGraceMs: 50 });
    const proc = await host.launch({ ...launchOptions(true), enginePath: "/opt/engine/chrome" });
    engine.exit({ code: 0, signal: null });
    await proc.cdp!.closed;
    expect(() => proc.cdp!.send("{}")).toThrow(/closed/);
  });

  it("gives null and no pipe switch on a real launch without cdp", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    for (const cdp of [false, undefined]) {
      const engine = pipeEngine();
      const host = createEngineHost({ spawner: engine.spawner, endpointGraceMs: 50 });
      const proc = await host.launch({ ...launchOptions(cdp), enginePath: "/opt/engine/chrome" });
      expect(proc.cdp).toBeNull();
      expect(engine.spawned[0]!.cdpPipe).toBeUndefined();
      expect(engine.spawned[0]!.args.some((arg) => arg.startsWith("--remote-debugging-"))).toBe(false);
      await proc.close();
    }
  });

  it("fails the launch and stops the engine when the spawner opened no pipe", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const engine = pipeEngine(false);
    const host = createEngineHost({ spawner: engine.spawner, endpointGraceMs: 50 });
    await expect(host.launch({ ...launchOptions(true), enginePath: "/opt/engine/chrome" })).rejects.toThrow(/no DevTools pipe streams/);
  });

  it("gives null on the fake engine, also with cdp", { timeout: 25_000 }, async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-host-"));
    const host = createEngineHost({ startupTimeoutMs: 20_000 });
    const proc = await host.launch(launchOptions(true));
    expect(proc.sessionId).toMatch(/^fake-session-/);
    expect(proc.cdp).toBeNull();
    await proc.close();
  });
});
