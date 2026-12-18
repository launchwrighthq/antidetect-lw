// The /api/sync routes through a running core on the fake engine (window-synchronizer spec
// 2.12). Rows: D4, D13, D21 and the refusal codes.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import type { ProfileSummary, SyncState } from "../src/index.ts";
import { PICTURE_MAX_WIDTH, scalePngToWidth } from "../src/sync/syncPicture.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

// An 8-bit RGB PNG whose every channel is shade(x), with filter 0 rows and no CRC check.
function rgbPng(width: number, height: number, shade: (x: number) => number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width * 3 }, (_, i) => shade(Math.floor(i / 3))))]);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const rows = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const PAGE = "https://site.test/";
const FAST = { minMs: 0, maxMs: 10 };

describe("sync API", () => {
  let dir: string;
  let harness: CoreHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-sync-api-"));
    harness = await startCoreHarness(dir);
  });

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function profile(name: string, deviceProfileId = "dev-desktop"): Promise<string> {
    return (await postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId })).id;
  }

  async function visibleLeader(): Promise<string> {
    const id = await profile("Leader");
    await postJson(harness.base, `/api/profiles/${id}/launch`, { display: "visible" });
    await postJson(harness.base, `/api/profiles/${id}/tools/navigate`, { url: PAGE });
    return id;
  }

  async function start(body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
    return requestJson(harness.base, "POST", "/api/sync", { jitter: FAST, ...body });
  }

  it("D13: refuses a hidden leader and a stopped leader with 422", async () => {
    const hidden = await profile("Hidden");
    const follower = await profile("Follower");
    await postJson(harness.base, `/api/profiles/${hidden}/launch`, { display: "hidden" });
    const refusedHidden = await start({ leaderId: hidden, followerIds: [follower] });
    expect([refusedHidden.status, refusedHidden.body.code]).toEqual([422, "leader_hidden"]);
    const stopped = await profile("Stopped");
    const refusedStopped = await start({ leaderId: stopped, followerIds: [follower] });
    expect([refusedStopped.status, refusedStopped.body.code]).toEqual([422, "leader_not_running"]);
  });

  it("D4: refuses a mobile follower beside a desktop leader at start and at add", async () => {
    const leader = await visibleLeader();
    const phone = await profile("Phone", "dev-mobile");
    const desk = await profile("Desk");
    const atStart = await start({ leaderId: leader, followerIds: [phone] });
    expect([atStart.status, atStart.body.code]).toEqual([422, "form_factor_mismatch"]);
    expect(String(atStart.body.message)).toContain("Phone");
    expect(String(atStart.body.message)).toContain("Leader");

    expect((await start({ leaderId: leader, followerIds: [desk] })).status).toBe(200);
    const atAdd = await requestJson(harness.base, "POST", "/api/sync/followers", { profileId: phone });
    expect([atAdd.status, atAdd.body.code]).toEqual([422, "form_factor_mismatch"]);
  });

  it("D21: refuses 21 followers; refuses the leader as a follower", async () => {
    const leader = await visibleLeader();
    const many = Array.from({ length: 21 }, (_, index) => `profile-${index}`);
    const tooMany = await start({ leaderId: leader, followerIds: many });
    expect([tooMany.status, tooMany.body.code]).toEqual([422, "too_many_followers"]);
    const self = await start({ leaderId: leader, followerIds: [leader] });
    expect([self.status, self.body.code]).toEqual([422, "follower_is_leader"]);
  });

  it("answers no_sync for a control with no sync", async () => {
    for (const path of ["/api/sync/pause", "/api/sync/resume", "/api/sync/stop"]) {
      const answer = await requestJson(harness.base, "POST", path);
      expect([answer.status, answer.body.code]).toEqual([409, "no_sync"]);
    }
  });

  it("D13: start launches a stopped follower hidden by default, answers a picture, and refuses a second start", async () => {
    const leader = await visibleLeader();
    const follower = await profile("Follower");
    const started = await start({ leaderId: leader, followerIds: [follower] });
    expect(started.status).toBe(200);
    const state = started.body as unknown as SyncState;
    expect(state.state).toBe("running");
    expect(state.leader).toEqual({ profileId: leader, name: "Leader" });
    expect(state.followers).toMatchObject([{ profileId: follower, display: "hidden", status: "in_sync" }]);
    expect(state.setup).toEqual({ leaderId: leader, followerIds: [follower], jitter: FAST, launchDisplay: "hidden" });

    const profiles = await (await fetch(`${harness.base}/api/profiles`)).json() as ProfileSummary[];
    expect(profiles.find((entry) => entry.id === leader)?.sync).toBe("leader");
    expect(profiles.find((entry) => entry.id === follower)).toMatchObject({ sync: "follower", display: "hidden" });

    const picture = await fetch(`${harness.base}/api/sync/followers/${follower}/picture`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await picture.arrayBuffer()).subarray(1, 4).toString("latin1")).toBe("PNG");

    const second = await start({ leaderId: leader, followerIds: [follower] });
    expect([second.status, second.body.code]).toEqual([409, "sync_active"]);
    expect(String(second.body.message)).toContain("Leader");

    const stopped = (await postJson<SyncState>(harness.base, "/api/sync/stop"));
    expect(stopped.state).toBe("idle");
    expect(stopped.ended?.reason).toBe("stopped");
    expect(harness.sessions.get(leader)).toBeDefined();
    expect(harness.sessions.get(follower)).toBeDefined();
  });

  it("D13: a picture wider than 320 px comes back 320 px wide", () => {
    const wide = rgbPng(640, 20, (x) => (x < 320 ? 0 : 255));
    const scaled = scalePngToWidth(wide, PICTURE_MAX_WIDTH);
    expect([scaled.readUInt32BE(16), scaled.readUInt32BE(20)]).toEqual([320, 10]);
    const pixels = inflateSync(scaled.subarray(41, 41 + scaled.readUInt32BE(33)));
    expect([pixels[1], pixels[1 + 319 * 3]]).toEqual([0, 255]);
    const narrow = rgbPng(100, 10, () => 9);
    expect(scalePngToWidth(narrow, PICTURE_MAX_WIDTH)).toBe(narrow);
  });

  it("arranges the leader and the visible followers and leaves a hidden follower alone", async () => {
    const leader = await visibleLeader();
    const [shown, hidden] = [await profile("Shown"), await profile("Hidden")];
    await postJson(harness.base, `/api/profiles/${shown}/launch`, { display: "visible" });
    await start({ leaderId: leader, followerIds: [shown, hidden] });
    const arranged = await requestJson(harness.base, "POST", "/api/sync/arrange", { layout: "grid" });
    expect(arranged.status).toBe(200);
    expect(arranged.body.sized).toBe(2);
    expect(Object.keys(arranged.body).sort()).toEqual(["notice", "positioned", "sized"]);
    const wrong = await requestJson(harness.base, "POST", "/api/sync/arrange", { layout: "spiral" });
    expect([wrong.status, wrong.body.code]).toEqual([400, "invalid_argument"]);
  });

  it("drops a follower and answers 404 for a profile outside the sync", async () => {
    const leader = await visibleLeader();
    const [first, second] = [await profile("First"), await profile("Second")];
    await start({ leaderId: leader, followerIds: [first, second], launchDisplay: "visible" });
    const dropped = await requestJson<SyncState>(harness.base, "DELETE", `/api/sync/followers/${first}`);
    expect(dropped.body.followers.map((entry) => entry.profileId)).toEqual([second]);
    expect(dropped.body.setup.followerIds).toEqual([second]);
    expect(harness.sessions.get(first)?.display).toBe("visible");
    const outside = await requestJson(harness.base, "POST", `/api/sync/followers/${first}/resync`);
    expect([outside.status, outside.body.code]).toEqual([404, "no_such_follower"]);
  });
});
