// The bridge against a real Chrome (automation-port R4 bridge proof, R11, R14).
// An engine-host double starts the fake engine for the private endpoint and the
// stock headless Chromium of ~/.cache/ms-playwright with --remote-debugging-pipe,
// through the engine host's spawner and CdpPipe. Stock playwright-core and
// puppeteer-core then connect through the core's endpoint. Human input is off:
// the fake engine gives no DevTools target ids. Skips when no Chromium exists.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import puppeteer from "puppeteer-core";
import { defaultProfileOptions, type CdpEndpoint } from "@antidetect/contracts";
import { CdpPipe, childProcessSpawner, type EngineHost, type EngineProcessHandle } from "@antidetect/engine-host";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import { until } from "./support/cdpDoubles.ts";

function stockChromium(): string | null {
  const root = join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(root)) return null;
  const builds = readdirSync(root)
    .filter((name) => /^chromium-\d+$/u.test(name))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  const preferred = builds.includes("chromium-1254") ? ["chromium-1254", ...builds] : builds;
  for (const build of preferred) {
    const binary = join(root, build, "chrome-linux64", "chrome");
    if (existsSync(binary)) return binary;
  }
  return null;
}

const CHROME = process.platform === "linux" ? stockChromium() : null;
if (!CHROME) process.stdout.write("cdpStockChromium: skipped, no stock Chromium under ~/.cache/ms-playwright on this host\n");

async function stopChrome(handle: EngineProcessHandle, pipe: CdpPipe): Promise<void> {
  // Closing fd 3 makes Chrome close the browser (remote_debugging_server.cc).
  pipe.close();
  const exited = await Promise.race([handle.exited.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 5_000))]);
  if (!exited) {
    handle.kill("SIGKILL");
    await handle.exited;
  }
}

function withStockChromium(host: EngineHost, binary: string, dataDirs: string[]): EngineHost {
  return {
    async launch(options) {
      const engine = await host.launch(options);
      if (!options.cdp) return { ...engine, cdp: null };
      const userDataDir = await mkdtemp(join(tmpdir(), "antidetect-stock-chrome-"));
      dataDirs.push(userDataDir);
      const handle = childProcessSpawner().spawn({
        file: binary,
        args: ["--headless", "--remote-debugging-pipe", `--user-data-dir=${userDataDir}`, "--no-first-run", "--no-default-browser-check", "about:blank"],
        cdpPipe: true,
      });
      if (!handle.cdpStreams) throw new Error("the spawner gave no DevTools pipe streams");
      const pipe = new CdpPipe(handle.cdpStreams);
      void handle.exited.then(() => pipe.close());
      return {
        ...engine,
        cdp: pipe,
        async close() {
          await stopChrome(handle, pipe);
          await engine.close();
        },
      };
    },
  };
}

describe.skipIf(!CHROME)("CDP bridge with stock Chromium", () => {
  let dir: string;
  let harness: CoreHarness;
  let profileId: string;
  let endpoint: CdpEndpoint;
  const dataDirs: string[] = [];

  const bridge = () => harness.sessions.get(profileId)!.cdp!.bridge;
  // The next client gets 409 until the reset after the last one is done.
  const released = async () => {
    await until(() => !bridge().connected, 10_000);
    await bridge().whenReset();
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-cdp-stock-"));
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: (host) => withStockChromium(host, CHROME!, dataDirs) });
    const defaults = defaultProfileOptions();
    const options = { ...defaults, automation: { ...defaults.automation, cdp: { enabled: true, humanInput: false } } };
    profileId = (await postJson<{ id: string }>(harness.base, "/api/profiles", { name: "stock", deviceProfileId: "dev-desktop", options })).id;
    endpoint = (await postJson<{ cdp: CdpEndpoint }>(harness.base, `/api/profiles/${profileId}/launch`)).cdp;
  }, 60_000);

  afterAll(async () => {
    await harness?.service.stop();
    for (const path of [dir, ...dataDirs]) await rm(path, { recursive: true, force: true });
  });

  it("lets Playwright connect over ws with noDefaults, refuses newContext, and resets on close", async () => {
    const browser = await chromium.connectOverCDP(endpoint.wsEndpoint, { noDefaults: true });
    expect(bridge().connected).toBe(true);
    const context = browser.contexts()[0]!;
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto("data:text/html,<title>probe</title><button>go</button>");
    expect(await page.title()).toBe("probe");
    await page.click("button");
    await expect(browser.newContext()).rejects.toThrow(/browser\.contexts\(\)\[0\]/u);
    await browser.close();
    await released();

    const reply = await bridge().call("Target.getTargets");
    const pages = (reply.result!.targetInfos as Array<{ type: string; attached: boolean }>).filter((target) => target.type === "page");
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.every((target) => !target.attached)).toBe(true);
  }, 60_000);

  it("lets Playwright connect through the http endpoint", async () => {
    const browser = await chromium.connectOverCDP(endpoint.httpEndpoint, { noDefaults: true });
    expect(browser.contexts()).toHaveLength(1);
    await browser.close();
    await released();
  }, 60_000);

  it("lets Puppeteer connect with defaultViewport: null", async () => {
    const browser = await puppeteer.connect({ browserWSEndpoint: endpoint.wsEndpoint, defaultViewport: null });
    const [page] = await browser.pages();
    expect(await page!.evaluate(() => 1 + 1)).toBe(2);
    await browser.disconnect();
    await released();
  }, 60_000);

  it("fails Puppeteer's default viewport with a message that names defaultViewport: null", async () => {
    const browser = await puppeteer.connect({ browserWSEndpoint: endpoint.wsEndpoint });
    try {
      await expect(browser.pages()).rejects.toThrow(/defaultViewport: null/u);
    } finally {
      await browser.disconnect();
    }
    await released();
  }, 60_000);
});
