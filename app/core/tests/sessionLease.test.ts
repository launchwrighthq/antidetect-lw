// The launch path of a provider or script proxy (spec 2026-11-19-programmable-proxy
// 2.3). The session manager hands the lease manager to the engine host, takes the
// exit region of the lease check, and stops the manager when the launch fails.
// The setup sets the region source to the proxy, so the exit applies (spec D41).

import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { defaultProfileOptions, type ProfileOptions } from "@antidetect/contracts";
import type { EngineClient, EngineHost, EngineLaunchOptions } from "@antidetect/engine-host";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import type { LeaseManager } from "@antidetect/proxy";
import { createSessionManager, type DeviceDb, type LeaseLaunch } from "../src/index.ts";

function profile(timezoneOverride?: string): BrowserProfile {
  return {
    id: "p1",
    name: "P1",
    status: "new",
    deviceProfileId: "dev-desktop",
    proxyId: "px1",
    userDataDir: join(tmpdir(), "antidetect-sl", "p1"),
    seeds: { canvas: "c", audio: "a", webgl: "w", rects: "r" },
    createdAt: new Date().toISOString(),
    timezoneOverride,
  };
}

interface Setup {
  launches: EngineLaunchOptions[];
  stops: () => number;
  manager: LeaseManager;
  startLeaseCalls: unknown[][];
  sessions: ReturnType<typeof createSessionManager>;
}

const PROXY_REGION: ProfileOptions = { ...defaultProfileOptions(), regionSource: "proxy" };
const CHICAGO = { lat: 41.88, lon: -87.63 };

function setup(options: { leased: boolean; failLaunch?: boolean; profileOptions?: ProfileOptions; timezoneOverride?: string }): Setup {
  const launches: EngineLaunchOptions[] = [];
  let stops = 0;
  const manager = { stop: () => (stops += 1) } as unknown as LeaseManager;
  const startLeaseCalls: unknown[][] = [];
  const engineHost: EngineHost = {
    launch: async (opts) => {
      launches.push(opts);
      if (options.failLaunch) throw new Error("engine exited before its socket was ready");
      return {
        sessionId: "s",
        socketPath: opts.socketPath,
        pid: 1,
        client: { call: async () => ({}), close: async () => {} } as unknown as EngineClient,
        exited: new Promise(() => {}),
        close: async () => {},
        cdp: null,
      };
    },
  };
  const stored = profile(options.timezoneOverride);
  const sessions = createSessionManager({
    engineHost,
    profiles: { get: async () => stored, update: async () => stored } as unknown as ProfileStore,
    deviceDb: { getConfig: () => sampleDesktopConfig(), getRow: () => null, listRows: () => [], close: () => {} } as DeviceDb,
    proxyConfigFor: () => Promise.resolve({ type: "HTTP", host: "static.example", port: 1 }),
    optionsFor: () => options.profileOptions ?? PROXY_REGION,
    torEndpoint: () => ({ host: "127.0.0.1", port: 9050 }),
    checkProxy: async () => ({ reachable: true, timezone: "Asia/Tokyo" }),
    recordProxyCheck: () => {},
    startLease: async (...args): Promise<LeaseLaunch | null> => {
      startLeaseCalls.push(args);
      return options.leased ? { manager, exit: { timezone: "America/Chicago", geo: CHICAGO }, checked: null, recovery: null } : null;
    },
  });
  return { launches, stops: () => stops, manager, startLeaseCalls, sessions };
}

describe("sessionManager with a lease source", () => {
  it("passes the lease manager to the engine host with no fixed proxy, and takes the lease exit timezone", async () => {
    const { sessions, launches, manager, startLeaseCalls } = setup({ leased: true });
    await sessions.launch("p1");
    expect(startLeaseCalls).toEqual([["p1", "px1", null]]);
    expect(launches[0]!.leaseManager).toBe(manager);
    expect(launches[0]!.proxy).toBeNull();
    expect(launches[0]!.deviceConfig.timezone).toBe("America/Chicago");
    expect(launches[0]!.deviceConfig.geolocation).toEqual({ latitude: 41.88, longitude: -87.63, accuracy: 20 });
    expect(launches[0]!.deviceConfig.locale).toBe("en-GB");
  });

  it("applies the profile locale and its region, not the lease exit, when the region source is the locale", async () => {
    const { sessions, launches } = setup({ leased: true, profileOptions: { ...defaultProfileOptions(), locale: "de-DE" } });
    await sessions.launch("p1");
    expect(launches[0]!.leaseManager).toBeDefined();
    expect(launches[0]!.deviceConfig.locale).toBe("de-DE");
    expect(launches[0]!.deviceConfig.navigator.languages).toEqual(["de-DE", "de", "en-US", "en"]);
    expect(launches[0]!.deviceConfig.timezone).toBe("Europe/Berlin");
  });

  it("stops the lease manager when the profile locale is not in the list", async () => {
    const { sessions, stops } = setup({ leased: true, profileOptions: { ...PROXY_REGION, locale: "xx-YY" } });
    await expect(sessions.launch("p1")).rejects.toThrow(/locale xx-YY is not in the locale list/);
    expect(stops()).toBe(1);
  });

  it("keeps the timezone override over the lease exit timezone", async () => {
    const { sessions, launches, startLeaseCalls } = setup({ leased: true, timezoneOverride: "Europe/Paris" });
    await sessions.launch("p1");
    expect(startLeaseCalls[0]).toEqual(["p1", "px1", "Europe/Paris"]);
    expect(launches[0]!.deviceConfig.timezone).toBe("Europe/Paris");
  });

  it("keeps the static path when the proxy has no source", async () => {
    const { sessions, launches } = setup({ leased: false });
    await sessions.launch("p1");
    expect(launches[0]!.proxy).toEqual({ type: "HTTP", host: "static.example", port: 1 });
    expect(launches[0]!).not.toHaveProperty("leaseManager");
    expect(launches[0]!.deviceConfig.timezone).toBe("Asia/Tokyo");
  });

  it("starts no lease for a TOR profile", async () => {
    const { sessions, launches, startLeaseCalls } = setup({ leased: true, profileOptions: { ...defaultProfileOptions(), tor: true } });
    await sessions.launch("p1");
    expect(startLeaseCalls).toEqual([]);
    expect(launches[0]!.proxy).toEqual({ type: "SOCKS5", host: "127.0.0.1", port: 9050 });
  });

  it("stops the lease manager when the engine launch fails", async () => {
    const { sessions, stops } = setup({ leased: true, failLaunch: true });
    await expect(sessions.launch("p1")).rejects.toThrow(/engine exited/);
    expect(stops()).toBe(1);
    expect(sessions.tileStatus("p1")).toBe("idle");
  });
});
