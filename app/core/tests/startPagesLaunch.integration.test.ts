// Start pages at launch on the fake engine (organisation spec 2.9, D9, D10):
// the launch opens each start page in a new tab, the first one active, and
// closes the empty start tab. {"startPages": false} opens none.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import type { LaunchAck, ProfileSummary } from "../src/index.ts";

const START_PAGES = ["https://start-one.example/", "https://start-two.example/path?q=1"];

let dir: string;
let harness: CoreHarness;

async function profileWithStartPages(name: string): Promise<string> {
  const created = await postJson<ProfileSummary>(harness.base, "/api/profiles", {
    name,
    deviceProfileId: "dev-desktop",
    options: { startPages: START_PAGES },
  });
  return created.id;
}

async function tabsOf(id: string) {
  const session = harness.sessions.get(id);
  if (!session) throw new Error(`profile ${id} is not running`);
  return session.automation.listTabs();
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "antidetect-start-pages-"));
  harness = await startCoreHarness(dir);
});

afterEach(async () => {
  await harness.service.stop();
  await rm(dir, { recursive: true, force: true });
});

describe("start pages at launch", () => {
  it("opens each start page, makes the first one active and closes the empty start tab", async () => {
    const id = await profileWithStartPages("With start pages");
    const ack = await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/launch`);
    expect(ack.startPages).toEqual({ opened: START_PAGES, skipped: [], failed: [] });

    const tabs = await tabsOf(id);
    expect(tabs.map((tab) => tab.url)).toEqual(START_PAGES);
    expect(tabs.filter((tab) => tab.active).map((tab) => tab.url)).toEqual([START_PAGES[0]]);
    expect(tabs.some((tab) => tab.url === "about:blank")).toBe(false);
  });

  it("opens no start page when the launch body sets startPages false", async () => {
    const id = await profileWithStartPages("Script driven");
    const ack = await postJson<LaunchAck>(harness.base, `/api/profiles/${id}/launch`, { startPages: false });
    expect(ack.startPages).toEqual({ opened: [], skipped: [], failed: [] });
    expect((await tabsOf(id)).map((tab) => tab.url)).toEqual(["about:blank"]);
  });
});
