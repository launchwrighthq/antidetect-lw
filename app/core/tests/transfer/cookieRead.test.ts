// The cookie read of a stopped profile (profile-backup-transfer spec 2.6, D5).
// The fake engine keeps its jar in Default/Cookies; a Windows engine keeps it in
// Default/Network/Cookies. The export reads every cookie with a headless run on
// a copy, and the profile folder stays the same byte for byte.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Cookie } from "@antidetect/contracts";
import { toCookieJson } from "../../src/transfer/cookieJson.ts";
import { CookieReads, readStoppedProfileCookies } from "../../src/transfer/cookieRead.ts";
import { createEngineHost, type EngineClient, type EngineHost, type EngineLaunchOptions, type EngineProcess } from "@antidetect/engine-host";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { DEVICE_ID, PASSPHRASE, extractArchive, listFiles, openCore, openWorld, type TransferWorld } from "./exportFixtures.ts";

let world: TransferWorld;

beforeEach(async () => {
  world = await openWorld();
});

afterEach(async () => {
  await world.close();
});

async function folderHashes(dir: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const path of (await listFiles(dir)).sort()) {
    hashes[path] = createHash("sha256").update(await readFile(join(dir, path))).digest("hex");
  }
  return hashes;
}

function byKey<T extends { domain: string; name: string }>(cookies: readonly T[]): T[] {
  return [...cookies].sort((a, b) => `${a.domain}|${a.name}`.localeCompare(`${b.domain}|${b.name}`));
}

describe("cookie read", () => {
  it("exports every cookie of a stopped profile and leaves its folder unchanged (D5)", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Signed In", deviceProfileId: DEVICE_ID });
    const session = await core.sessions.launch(profile.id, { display: "hidden" });
    await session.automation.navigate("https://shop.example/");
    await session.automation.navigate("http://news.example/today");
    const live = await session.automation.getCookies();
    expect(live.length).toBe(4);
    await core.sessions.stop(profile.id);

    const before = await folderHashes(profile.userDataDir);
    expect(Object.keys(before)).toContain("Default/Cookies");
    const job = await core.exports.settled((await core.exports.start(profile.id, { passphrase: PASSPHRASE })).id);
    expect(job.state).toBe("done");
    expect(await folderHashes(profile.userDataDir)).toEqual(before);

    const staging = await mkdtemp(join(world.dir, "extract-"));
    const archive = await extractArchive(job.path!, { kind: "passphrase", passphrase: PASSPHRASE }, staging);
    expect(byKey(archive.cookies as Array<{ domain: string; name: string }>)).toEqual(toCookieJson(byKey(live)));
    expect((archive.manifest as { cookieCount: number }).cookieCount).toBe(live.length);
  });

  it("returns no cookies and starts no engine for a profile with no Cookies file", async () => {
    const launches: EngineLaunchOptions[] = [];
    const host: EngineHost = {
      launch: async (options) => {
        launches.push(options);
        throw new Error("no launch expected");
      },
    };
    const profile = await world.profiles.create({ name: "Fresh", deviceProfileId: DEVICE_ID });
    expect(await readStoppedProfileCookies({ engineHost: host }, profile, sampleDesktopConfig())).toEqual([]);
    expect(launches).toEqual([]);
  });

  it("reads a Windows jar in Default/Network with its journal at the same path in the copy (D5)", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Windows", deviceProfileId: DEVICE_ID });
    const session = await core.sessions.launch(profile.id, { display: "hidden" });
    await session.automation.navigate("https://win.example/");
    await core.sessions.stop(profile.id);
    const network = join(profile.userDataDir, "Default", "Network");
    await mkdir(network, { recursive: true });
    await rename(join(profile.userDataDir, "Default", "Cookies"), join(network, "Cookies"));
    await writeFile(join(network, "Cookies-journal"), "journal");

    const real = createEngineHost({});
    const copied: string[] = [];
    // Plays the Windows engine: it finds the jar under Network/ of the copy.
    const host: EngineHost = {
      launch: async (options) => {
        const copyNetwork = join(options.userDataDir, "Default", "Network");
        for (const name of ["Cookies", "Cookies-journal"]) {
          if (existsSync(join(copyNetwork, name))) copied.push(name);
        }
        await rename(join(copyNetwork, "Cookies"), join(options.userDataDir, "Default", "Cookies"));
        return real.launch(options);
      },
    };
    const cookies = await readStoppedProfileCookies({ engineHost: host }, profile, sampleDesktopConfig());
    expect(copied).toEqual(["Cookies", "Cookies-journal"]);
    expect(cookies.map((cookie) => cookie.name).sort()).toEqual(["prefs", "sid"]);
  });

  it("launches headless on a temp copy with no proxy, and removes the copy", async () => {
    const core = openCore(world);
    const profile = await world.profiles.create({ name: "Copy", deviceProfileId: DEVICE_ID });
    const session = await core.sessions.launch(profile.id, { display: "hidden" });
    await session.automation.navigate("https://copy.example/");
    await core.sessions.stop(profile.id);

    const real = createEngineHost({});
    const launches: EngineLaunchOptions[] = [];
    const host: EngineHost = {
      launch: (options) => {
        launches.push(options);
        return real.launch(options);
      },
    };
    const cookies = await readStoppedProfileCookies({ engineHost: host }, profile, sampleDesktopConfig());
    expect(cookies.map((cookie) => cookie.name).sort()).toEqual(["prefs", "sid"]);
    expect(launches).toHaveLength(1);
    expect(launches[0]!.headless).toBe(true);
    expect(launches[0]!.proxy).toBeNull();
    expect(launches[0]!.userDataDir).not.toBe(profile.userDataDir);
    expect(existsSync(launches[0]!.userDataDir)).toBe(false);
  });

  describe("core stop", () => {
    async function stoppedProfileWithCookies() {
      const core = openCore(world);
      const profile = await world.profiles.create({ name: "Stop", deviceProfileId: DEVICE_ID });
      const session = await core.sessions.launch(profile.id, { display: "hidden" });
      await session.automation.navigate("https://stop.example/");
      await core.sessions.stop(profile.id);
      return profile;
    }

    // An engine whose getCookies answers only when the engine closes.
    function hangingEngine(options: EngineLaunchOptions, closes: string[]): EngineProcess {
      let fail: (error: Error) => void = () => {};
      return {
        sessionId: "cookie-read",
        socketPath: options.socketPath,
        pid: 0,
        client: { call: () => new Promise<never>((_, reject) => (fail = reject)), close: async () => {} } as unknown as EngineClient,
        cdp: null,
        exited: new Promise(() => {}),
        close: async () => {
          closes.push(options.userDataDir);
          fail(new Error("engine closed"));
        },
      };
    }

    it("closes the engine of a read in flight and removes its copy before stop resolves", async () => {
      const profile = await stoppedProfileWithCookies();
      const closes: string[] = [];
      const launched: EngineLaunchOptions[] = [];
      const host: EngineHost = {
        launch: async (options) => {
          launched.push(options);
          return hangingEngine(options, closes);
        },
      };
      const reads = new CookieReads();
      const read = reads.read({ engineHost: host }, profile, sampleDesktopConfig());
      const failed = expect(read).rejects.toThrow(/engine closed/);
      while (launched.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
      await reads.stop();
      expect(closes).toEqual([launched[0]!.userDataDir]);
      expect(existsSync(launched[0]!.userDataDir)).toBe(false);
      await failed;
      await expect(reads.read({ engineHost: host }, profile, sampleDesktopConfig())).rejects.toThrow(/core is stopping/);
    });

    it("closes an engine whose launch ends after the stop began", async () => {
      const profile = await stoppedProfileWithCookies();
      const closes: string[] = [];
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let options: EngineLaunchOptions | undefined;
      const host: EngineHost = {
        launch: async (launch) => {
          options = launch;
          await gate;
          return hangingEngine(launch, closes);
        },
      };
      const reads = new CookieReads();
      const read = reads.read({ engineHost: host }, profile, sampleDesktopConfig());
      const failed = expect(read).rejects.toThrow(/core stopped during the launch/);
      while (options === undefined) await new Promise((resolve) => setTimeout(resolve, 1));
      let stopped = false;
      const stopping = reads.stop().then(() => {
        stopped = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(stopped).toBe(false);
      release();
      await stopping;
      expect(closes).toEqual([options.userDataDir]);
      expect(existsSync(options.userDataDir)).toBe(false);
      await failed;
    });
  });
});
