// Start pages (organisation spec 2.9): the "Start page input" check (R1), and the
// open step against the reference fake engine through AutomationClient (D9, D10).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeEngine, createEngineServer, makeHandlers, sampleDesktopConfig } from "@antidetect/fake-engine";
import { AutomationClient, RecordingInjector, connectIpcClient, type EngineClient } from "@antidetect/engine-host";
import { HttpError } from "../src/errors.ts";
import { normalizeStartPages, openStartPages, type StartPagesAutomation } from "../src/startPages.ts";

function refusal(input: unknown): HttpError {
  try {
    normalizeStartPages(input);
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error(`normalizeStartPages accepted ${JSON.stringify(input)}`);
}

describe("start page input", () => {
  it.each(["javascript:alert(1)", "file:///etc/passwd", "chrome://settings", "data:text/html,hi", "mailto:a@b.c"])(
    "refuses %s with invalid_start_page and the entry",
    (entry) => {
      const error = refusal([entry]);
      expect(error.statusCode).toBe(422);
      expect(error.code).toBe("invalid_start_page");
      expect(error.fields).toEqual({ entry });
    },
  );

  it("gives a bare host or path https://", () => {
    expect(normalizeStartPages(["example.com", "example.com/path?q=1", "localhost:3000/x"])).toEqual([
      "https://example.com/",
      "https://example.com/path?q=1",
      "https://localhost:3000/x",
    ]);
  });

  it("stores an http or https URL as its WHATWG serialization", () => {
    expect(normalizeStartPages(["HTTP://Example.COM", " https://example.com:443/a b "])).toEqual([
      "http://example.com/",
      "https://example.com/a%20b",
    ]);
  });

  it("refuses 11 entries, a 2,049-character entry, an empty entry and a non-list", () => {
    expect(normalizeStartPages(Array.from({ length: 10 }, (_, i) => `example.com/${i}`))).toHaveLength(10);
    expect(refusal(Array.from({ length: 11 }, (_, i) => `example.com/${i}`)).code).toBe("invalid_start_page");
    const long = `https://example.com/${"a".repeat(2049 - "https://example.com/".length)}`;
    expect(long).toHaveLength(2049);
    expect(refusal([long]).code).toBe("invalid_start_page");
    expect(normalizeStartPages([long.slice(0, 2048)])).toEqual([long.slice(0, 2048)]);
    expect(refusal([""]).code).toBe("invalid_start_page");
    expect(refusal("https://example.com/").code).toBe("invalid_start_page");
    expect(refusal([42]).code).toBe("invalid_start_page");
  });
});

describe("openStartPages on the fake engine", () => {
  const PAGES = ["https://start-one.example/", "https://start-two.example/path?q=1"];
  let dir: string;
  let server: net.Server;
  let client: EngineClient;
  let automation: AutomationClient;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-start-pages-"));
    const socketPath = join(dir, "engine.sock");
    server = await createEngineServer(makeHandlers(new FakeEngine()), socketPath);
    client = await connectIpcClient(socketPath);
    automation = new AutomationClient(client, new RecordingInjector());
    await client.call("launch", { deviceConfig: sampleDesktopConfig(), proxy: null, userDataDir: dir });
  });

  afterEach(async () => {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  it("opens two pages, the first active and default, and closes the blank start tab", async () => {
    expect((await automation.listTabs()).map((tab) => tab.url)).toEqual(["about:blank"]);
    expect(await openStartPages(automation, PAGES)).toEqual({ opened: PAGES, skipped: [], failed: [] });
    const tabs = await automation.listTabs();
    expect(tabs.map((tab) => tab.url)).toEqual(PAGES);
    expect(tabs.filter((tab) => tab.active).map((tab) => tab.url)).toEqual([PAGES[0]]);
    expect(tabs.filter((tab) => tab.default).map((tab) => tab.url)).toEqual([PAGES[0]]);
  });

  it("skips a page a restored tab already shows, fragment aside, and keeps that tab", async () => {
    await automation.navigate(`${PAGES[0]}#section`);
    expect(await openStartPages(automation, PAGES)).toEqual({ opened: [PAGES[1]], skipped: [PAGES[0]], failed: [] });
    const tabs = await automation.listTabs();
    expect(tabs.map((tab) => tab.url)).toEqual([`${PAGES[0]}#section`, PAGES[1]]);
    expect(tabs.find((tab) => tab.default)?.url).toBe(PAGES[1]);
    expect(await openStartPages(automation, PAGES)).toEqual({ opened: [], skipped: PAGES, failed: [] });
  });

  it("puts a failing newTab in failed, opens the rest in the foreground and never throws", async () => {
    const failing: StartPagesAutomation = {
      listTabs: () => automation.listTabs(),
      closeTab: (tab) => automation.closeTab(tab),
      newTab: async (options) => {
        if (options?.url === PAGES[0]) throw new Error("engine refused the tab");
        return automation.newTab(options);
      },
    };
    expect(await openStartPages(failing, PAGES)).toEqual({
      opened: [PAGES[1]],
      skipped: [],
      failed: [{ url: PAGES[0], message: "engine refused the tab" }],
    });
    const tabs = await automation.listTabs();
    expect(tabs.map((tab) => tab.url)).toEqual([PAGES[1]]);
    expect(tabs[0]).toMatchObject({ active: true, default: true });
  });

  it("puts every page left at the time limit in failed and keeps the blank tab", async () => {
    const stalled: StartPagesAutomation = {
      listTabs: () => automation.listTabs(),
      closeTab: (tab) => automation.closeTab(tab),
      newTab: () => new Promise(() => undefined),
    };
    const result = await openStartPages(stalled, PAGES, 50);
    expect(result.opened).toEqual([]);
    expect(result.failed.map((entry) => entry.url)).toEqual(PAGES);
    expect(result.failed[0]?.message).toMatch(/50 ms limit/);
    expect((await automation.listTabs()).map((tab) => tab.url)).toEqual(["about:blank"]);
  });

  it("does nothing with no start page", async () => {
    expect(await openStartPages(automation, [])).toEqual({ opened: [], skipped: [], failed: [] });
    expect((await automation.listTabs()).map((tab) => tab.url)).toEqual(["about:blank"]);
  });
});
