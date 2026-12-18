// The TOR SOCKS endpoint (app spec 2.5 option 3, R29): a Settings field, with
// ANTIDETECT_TOR_SOCKS as an override. A TOR launch with neither set answers 422
// with a message that says where to set it.

import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineHost, EngineLaunchOptions } from "@antidetect/engine-host";
import { resolveConfig } from "../src/config.ts";
import type { AppSettings, ProfileSummary } from "../src/index.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

describe("ANTIDETECT_TOR_SOCKS", () => {
  it("refuses a value that is not host:port at start", () => {
    expect(() => resolveConfig({ dataDir: "/data", torSocksEndpoint: "localhost" })).toThrow(
      'ANTIDETECT_TOR_SOCKS "localhost" is not host:port; set it as 127.0.0.1:9050, or leave it unset',
    );
    expect(resolveConfig({ dataDir: "/data", torSocksEndpoint: "" }).torSocksEndpoint).toBeUndefined();
  });
});

describe("the TOR SOCKS endpoint setting", { timeout: 30_000 }, () => {
  let dir: string;
  let harness: CoreHarness | undefined;
  let launches: EngineLaunchOptions[];

  async function start(torSocksEndpoint?: string): Promise<CoreHarness> {
    dir = await mkdtemp(join(tmpdir(), "antidetect-tor-setting-"));
    launches = [];
    const recording = (host: EngineHost): EngineHost => ({
      launch: async (options) => {
        launches.push(options);
        return host.launch(options);
      },
    });
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: recording, torSocksEndpoint });
    return harness;
  }

  async function torProfile(core: CoreHarness): Promise<ProfileSummary> {
    return postJson<ProfileSummary>(core.base, "/api/profiles", { name: "Onion", deviceProfileId: "dev-desktop", options: { tor: true } });
  }

  afterEach(async () => {
    await harness?.service.stop();
    harness = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  it("is empty by default, and a TOR launch then says where to set it", async () => {
    const core = await start();
    expect((await requestJson<AppSettings>(core.base, "GET", "/api/settings")).body.torSocksEndpoint).toBe("");
    const profile = await torProfile(core);
    const launch = await requestJson(core.base, "POST", `/api/profiles/${profile.id}/launch`);
    expect(launch.status).toBe(422);
    expect(launch.body).toMatchObject({
      message: `profile ${profile.id} requests TOR, but no TOR SOCKS endpoint is set; set "TOR SOCKS endpoint" in Settings, General (host:port, such as 127.0.0.1:9050 for a local tor daemon), or ANTIDETECT_TOR_SOCKS in the core environment`,
    });
  });

  it("routes a TOR launch over the endpoint the setting holds", async () => {
    const core = await start();
    const saved = await requestJson<AppSettings>(core.base, "PATCH", "/api/settings", { torSocksEndpoint: "127.0.0.1:9050" });
    expect(saved.body.torSocksEndpoint).toBe("127.0.0.1:9050");
    const profile = await torProfile(core);
    expect((await requestJson(core.base, "POST", `/api/profiles/${profile.id}/launch`)).status).toBe(200);
    expect(launches.at(-1)?.proxy).toEqual({ type: "SOCKS5", host: "127.0.0.1", port: 9050 });
  });

  it("refuses a value that is not host:port with 422 invalid_setting", async () => {
    const core = await start();
    const refused = await requestJson(core.base, "PATCH", "/api/settings", { torSocksEndpoint: "localhost" });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "invalid_setting", message: 'torSocksEndpoint "localhost" is not host:port; send 127.0.0.1:9050, or "" for none' });
  });

  it("follows the environment override and refuses a PATCH that contradicts it", async () => {
    const core = await start("192.0.2.5:9150");
    expect((await requestJson<AppSettings>(core.base, "GET", "/api/settings")).body.torSocksEndpoint).toBe("192.0.2.5:9150");
    const refused = await requestJson(core.base, "PATCH", "/api/settings", { torSocksEndpoint: "127.0.0.1:9050" });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: "invalid_setting", message: "ANTIDETECT_TOR_SOCKS=192.0.2.5:9150 in the core environment sets the TOR SOCKS endpoint; remove it from the core service to use this field" });
    const profile = await torProfile(core);
    expect((await requestJson(core.base, "POST", `/api/profiles/${profile.id}/launch`)).status).toBe(200);
    expect(launches.at(-1)?.proxy).toEqual({ type: "SOCKS5", host: "192.0.2.5", port: 9150 });
  });
});
