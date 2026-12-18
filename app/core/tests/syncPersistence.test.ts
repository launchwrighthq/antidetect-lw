// The last setup survives a core restart, and no typed text or target descriptor reaches the
// log or the data folder (window-synchronizer spec 2.12, D17).

import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InputEvent } from "@antidetect/contracts";
import { fakePersonInput } from "@antidetect/fake-engine";
import { inspect } from "@antidetect/mcp";
import type { ProfileSummary, SyncState } from "../src/index.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";
import { descriptor, ev } from "./sync/syncHarness.ts";

const TYPED = "zq-secret-7731";
const SEARCH_BOX = descriptor();

async function filesUnder(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

async function waitFor(check: () => Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 10000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("sync persistence", { timeout: 30000 }, () => {
  let dir: string;
  let harness: CoreHarness | undefined;

  afterEach(async () => {
    await harness?.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("D17: GET /api/sync returns the last setup after a restart; no text or descriptor on disk or in the log", async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-sync-persist-"));
    const lines: string[] = [];
    harness = await startCoreHarness(dir, undefined, { sync: { log: (line) => lines.push(line) } });
    const base = harness.base;
    const create = async (name: string) => (await postJson<ProfileSummary>(base, "/api/profiles", { name, deviceProfileId: "dev-desktop" })).id;
    const [leader, follower] = [await create("Leader"), await create("Follower")];
    await postJson(base, `/api/profiles/${leader}/launch`, { display: "visible" });
    await harness.sessions.get(leader)!.controller.call("navigate", { url: "https://site.test/" });
    const jitter = { minMs: 0, maxMs: 15 };
    expect((await requestJson(base, "POST", "/api/sync", { leaderId: leader, followerIds: [follower], jitter, launchDisplay: "visible" })).status).toBe(200);

    const { tabs } = await harness.sessions.get(leader)!.controller.call("listTabs", {});
    const tab = tabs.find((entry) => entry.default)!.id;
    const at = Date.now();
    const typing: InputEvent[] = [...TYPED].map((char, index) => ev.key(at + 200 + index * 30, char, char, [], tab));
    await fakePersonInput(await harness.socketOf(leader), [
      ev.down(at, 100, 84, SEARCH_BOX, tab),
      ev.up(at + 60, 100, 84, tab),
      ...typing,
      ev.key(at + 200 + TYPED.length * 30 + 50, "Enter", "", [], tab),
    ]);
    const followerController = harness.sessions.get(follower)!.controller;
    const search = { selector: 'role=textbox[name="Search"]', nth: 0 };
    await waitFor(async () => (await inspect(followerController, search)).value === TYPED, "the mirrored text");

    await postJson(base, "/api/sync/stop");
    await harness.service.stop();
    harness = await startCoreHarness(dir, undefined, { keychain: harness.keychain, sync: { log: (line) => lines.push(line) } });
    const state = (await requestJson<SyncState>(harness.base, "GET", "/api/sync")).body;
    expect(state.state).toBe("idle");
    expect(state.setup).toEqual({ leaderId: leader, followerIds: [follower], jitter, launchDisplay: "visible" });

    expect(lines.some((line) => line.includes("action text"))).toBe(true);
    for (const line of lines) {
      expect(line).not.toContain(TYPED);
      expect(line).not.toContain(SEARCH_BOX.cssPath);
    }
    for (const file of await filesUnder(dir)) {
      const bytes = await readFile(file);
      expect(bytes.includes(TYPED), file).toBe(false);
      expect(bytes.includes(SEARCH_BOX.cssPath), file).toBe(false);
    }
  });
});
