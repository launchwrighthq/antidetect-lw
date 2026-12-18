// The holder side of the run lock with a fake clock (team-sharing spec 2.7;
// R205, and the heartbeat half of R206).

import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRunLock } from "../../src/team/runLock.ts";
import { fakeClock, GROUP, settle, startTeamTestCore, waitFor, type TeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

function lockClient(answers: { stopRequested: boolean } | "hang") {
  return {
    acquire: vi.fn(async () => ({ fence: 7, expiresAt: new Date().toISOString(), kind: "run" as const })),
    heartbeat: vi.fn(() => (answers === "hang" ? new Promise<never>(() => {}) : Promise.resolve({ expiresAt: "", ...answers }))),
    release: vi.fn(async () => {}),
  };
}

describe("run lock", () => {
  it("sends a heartbeat every 30 s with the fence", async () => {
    const clock = fakeClock();
    const client = lockClient({ stopRequested: false });
    const lock = createRunLock({ client, clock, handlers: { onStopRequested: vi.fn(), onSelfStop: vi.fn() } });
    await lock.acquire("p1");
    await clock.advance(29_000);
    expect(client.heartbeat).not.toHaveBeenCalled();
    await clock.advance(1_000);
    expect(client.heartbeat).toHaveBeenCalledWith("p1", 7);
    await clock.advance(60_000);
    expect(client.heartbeat).toHaveBeenCalledTimes(3);
    lock.dispose();
  });

  it("calls onStopRequested once when a heartbeat answer asks for a stop", async () => {
    const clock = fakeClock();
    const onStopRequested = vi.fn();
    const lock = createRunLock({ client: lockClient({ stopRequested: true }), clock, handlers: { onStopRequested, onSelfStop: vi.fn() } });
    await lock.acquire("p1");
    await clock.advance(90_000);
    expect(onStopRequested).toHaveBeenCalledTimes(1);
    lock.dispose();
  });

  it("self-stops 120 s after the last heartbeat answer, not before", async () => {
    const clock = fakeClock();
    const onSelfStop = vi.fn();
    const lock = createRunLock({ client: lockClient("hang"), clock, handlers: { onStopRequested: vi.fn(), onSelfStop }, log: () => {} });
    await lock.acquire("p1");
    await clock.advance(119_000);
    expect(onSelfStop).not.toHaveBeenCalled();
    await clock.advance(1_000);
    expect(onSelfStop).toHaveBeenCalledWith("p1");
    expect(lock.held("p1")).toBeUndefined();
  });

  it("a checkout lock sends no heartbeat", async () => {
    const clock = fakeClock();
    const client = lockClient({ stopRequested: false });
    client.acquire.mockResolvedValueOnce({ fence: 3, expiresAt: new Date().toISOString(), kind: "checkout" as never });
    const lock = createRunLock({ client, clock, handlers: { onStopRequested: vi.fn(), onSelfStop: vi.fn() } });
    await lock.acquire("p1", "checkout", 2);
    await clock.advance(600_000);
    expect(client.heartbeat).not.toHaveBeenCalled();
    expect(client.acquire).toHaveBeenCalledWith("p1", { kind: "checkout", days: 2 });
  });
});

describe("R205: a holder with no heartbeat answer for 120 s", () => {
  let root: string;
  let core: TeamTestCore;

  afterEach(async () => {
    await core.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("closes its engine, keeps the data as upload_pending, and the lease ends 150 s after the last heartbeat", async () => {
    root = mkdtempSync(join(tmpdir(), "team-selfstop-"));
    await mkdir(join(root, "a"));
    const server = new StubTeamServer();
    const clock = fakeClock();
    core = await startTeamTestCore(join(root, "a"), server, { machine: "laptop", clock });
    const id = await core.createProfile("Runs");
    await core.team.sync.share(id, GROUP);
    const session = await core.sessions.launch(id);
    const lastBeat = server.now();
    core.control.hangHeartbeat = true;
    core.identity.online = false;

    await clock.advance(119_000);
    expect(core.sessions.get(id)).toBeDefined();
    await clock.advance(1_000);
    await waitFor(() => core.sessions.get(id) === undefined);
    await settle();
    expect(() => process.kill(session.pid, 0)).toThrow();
    const summary = await core.api.profileSummaryOf(id);
    expect(summary.team?.sync.state).toBe("upload_pending");
    expect(core.events.find((event) => event.action === "profile.stopped")?.detail).toMatchObject({ reason: "self_stop", revisionUploaded: null });

    server.nowMs = lastBeat + 149_000;
    expect(server.liveLock(id)).not.toBeNull();
    server.nowMs = lastBeat + 150_000;
    expect(server.liveLock(id)).toBeNull();
  });
});
