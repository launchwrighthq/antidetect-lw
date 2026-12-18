// The core checks of stop-all-restore spec 3.3 on a running core. A held engine
// host spawns nothing, so a test holds launches in flight and frees them.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInMemoryKeychain, type KeychainStore } from "@antidetect/proxy";
import type { RestoreLaunchAck, RestoreSet, StopAllAck } from "@antidetect/contracts";
import { CoreApi, profileLifecycle, type BatchDto, type ProfileSummary } from "../src/index.ts";
import { harnessLifecycle, heldEngineHost, startCoreHarness, waitFor, type CoreHarness, type HeldEngineHost, type JsonReply } from "./support/coreHarness.ts";

const GIB = 1024 ** 3;
const UI = { "x-antidetect-via": "ui" };

async function call<T = Record<string, unknown>>(
  base: string,
  method: string,
  path: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<JsonReply<T>> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return { status: response.status, body: (text === "" ? {} : JSON.parse(text)) as T };
}

describe("stop all and restore", () => {
  let dir: string;
  let keychain: KeychainStore;
  let engine: HeldEngineHost;
  let freeMemory: number;
  let harness: CoreHarness;
  const extra: CoreHarness[] = [];

  async function start(host: HeldEngineHost): Promise<CoreHarness> {
    return startCoreHarness(dir, undefined, {
      keychain,
      wrapEngineHost: () => host.host,
      availableMemoryBytes: () => Promise.resolve(freeMemory),
    });
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-stop-all-"));
    keychain = createInMemoryKeychain();
    engine = heldEngineHost(false);
    freeMemory = 64 * GIB;
    harness = await start(engine);
  });

  afterEach(async () => {
    engine.releaseAll();
    for (const other of extra.splice(0)) await other.service.stop();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function createProfile(name: string, body: Record<string, unknown> = {}): Promise<string> {
    const reply = await call<ProfileSummary>(harness.base, "POST", "/api/profiles", {
      body: { name, deviceProfileId: "dev-desktop", ...body },
    });
    expect(reply.status).toBe(200);
    return reply.body.id;
  }

  async function launch(id: string, display: "visible" | "hidden" = "visible", headers: Record<string, string> = UI): Promise<void> {
    const reply = await call(harness.base, "POST", `/api/profiles/${id}/launch`, { body: { display }, headers });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  }

  function runningRows(on: CoreHarness = harness): Array<{ profile_id: string; display: string }> {
    return on.db.prepare("SELECT profile_id, display FROM running_profiles ORDER BY launched_at, rowid").all() as Array<{
      profile_id: string;
      display: string;
    }>;
  }

  async function readSet(on: CoreHarness = harness): Promise<RestoreSet | null> {
    const reply = await call<RestoreSet | null>(on.base, "GET", "/api/restore-set");
    expect(reply.status).toBe(200);
    return reply.body;
  }

  async function endOf(batchId: string, on: CoreHarness = harness): Promise<BatchDto> {
    let batch: BatchDto | undefined;
    await waitFor(async () => {
      batch = (await call<BatchDto>(on.base, "GET", `/api/batches/${batchId}`)).body;
      return batch.state !== "running" && batch.state !== "cancelling";
    }, `batch ${batchId} to end`);
    return batch!;
  }

  async function stopAll(): Promise<StopAllAck> {
    const reply = await call<StopAllAck>(harness.base, "POST", "/api/running/stop");
    expect(reply.status, JSON.stringify(reply.body)).toBe(202);
    return reply.body;
  }

  // A set from launches with the UI header, then Stop all.
  async function savedSet(displays: Array<"visible" | "hidden">): Promise<string[]> {
    const ids: string[] = [];
    for (const [n, display] of displays.entries()) {
      ids.push(await createProfile(`Saved ${n + 1}`));
      await launch(ids[n]!, display);
    }
    const ack = await stopAll();
    expect(ack.saved).toBe(displays.length);
    await endOf(ack.batchId);
    return ids;
  }

  async function restore(): Promise<BatchDto> {
    const reply = await call<RestoreLaunchAck>(harness.base, "POST", "/api/restore-set/launch");
    expect(reply.status, JSON.stringify(reply.body)).toBe(202);
    return endOf(reply.body.batchId);
  }

  it("D2, D4, D11: Stop all stops 3 sessions in two groups and saves them with their displays", async () => {
    const group = (await call<{ id: string }>(harness.base, "POST", "/api/groups", { body: { name: "Other" } })).body.id;
    const ids = [await createProfile("One"), await createProfile("Two", { groupId: group }), await createProfile("Three")];
    await launch(ids[0]!);
    await launch(ids[1]!, "hidden");
    await launch(ids[2]!);

    const ack = await stopAll();
    expect(ack.saved).toBe(3);
    const batch = await endOf(ack.batchId);
    expect(batch).toMatchObject({ action: "stop", state: "finished", total: 3, params: { stopAll: true } });
    expect(batch.counts.done).toBe(3);
    expect(harness.sessions.listActive()).toHaveLength(0);
    expect(runningRows()).toHaveLength(0);

    const set = await readSet();
    expect(set?.cause).toBe("stop_all");
    expect(set?.profiles.map((profile) => [profile.id, profile.display])).toEqual([
      [ids[0], "visible"],
      [ids[1], "hidden"],
      [ids[2], "visible"],
    ]);
  });

  it("D2: Stop all during a launch batch cancels it, and no session runs at the end", async () => {
    const ids: string[] = [];
    for (let n = 1; n <= 5; n += 1) ids.push(await createProfile(`Batch ${n}`));
    engine.hold = true;
    const launchBatch = (await call<BatchDto>(harness.base, "POST", "/api/batches", { body: { action: "launch", profileIds: ids }, headers: UI }))
      .body;
    await waitFor(() => engine.waiting() === 2, "2 held launches");

    const ack = await stopAll();
    expect(ack.saved).toBe(0);
    engine.releaseAll();
    expect((await endOf(launchBatch.id)).state).toBe("cancelled");
    const stopBatch = await endOf(ack.batchId);
    expect(stopBatch.total).toBe(2);
    expect(stopBatch.items.every((item) => item.state === "done")).toBe(true);
    expect(harness.sessions.listActive()).toHaveLength(0);
    expect(runningRows()).toHaveLength(0);
  });

  it("D2: a stop item waits for a slow launch, then stops it", async () => {
    const id = await createProfile("Slow");
    engine.hold = true;
    const launching = call(harness.base, "POST", `/api/profiles/${id}/launch`, { headers: UI });
    await waitFor(() => engine.waiting() === 1, "the held launch");

    const ack = await stopAll();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await call<BatchDto>(harness.base, "GET", `/api/batches/${ack.batchId}`)).body.state).toBe("running");
    engine.releaseAll();
    expect((await launching).status).toBe(200);
    const batch = await endOf(ack.batchId);
    expect(batch.items[0]).toMatchObject({ profileId: id, state: "done" });
    expect(harness.sessions.listActive()).toHaveLength(0);
    expect(runningRows()).toHaveLength(0);
  });

  it("D5, R1: Stop all with nothing running answers 409 nothing_running and keeps the earlier set", async () => {
    await savedSet(["visible", "hidden"]);
    const before = await readSet();
    const reply = await call(harness.base, "POST", "/api/running/stop");
    expect(reply.status).toBe(409);
    expect(reply.body.code).toBe("nothing_running");
    expect(await readSet()).toEqual(before);
  });

  it("D3, D4: a core stop keeps the record, and the next start saves it with cause core_stop", async () => {
    const ids = [await createProfile("A"), await createProfile("B")];
    await launch(ids[0]!);
    await launch(ids[1]!, "hidden");
    await harness.service.stop();

    harness = await start(engine);
    const set = await readSet();
    expect(set?.cause).toBe("core_stop");
    expect(set?.profiles.map((profile) => [profile.id, profile.display])).toEqual([
      [ids[0], "visible"],
      [ids[1], "hidden"],
    ]);
    expect(runningRows()).toHaveLength(0);
    expect(engine.launches).toHaveLength(2);
  });

  it("D3: after a crash with no stop, the next start makes a set of the rows", async () => {
    const ids = [await createProfile("A"), await createProfile("B")];
    await launch(ids[0]!);
    await launch(ids[1]!);
    expect(runningRows().map((row) => row.profile_id)).toEqual(ids);

    // The first core runs no stop code before the second opens the same database.
    const second = await start(heldEngineHost(false));
    extra.push(second);
    const set = await readSet(second);
    expect(set?.cause).toBe("core_stop");
    expect(set?.profiles.map((profile) => profile.id)).toEqual(ids);
    expect(runningRows(second)).toHaveLength(0);
  });

  it("D13: an engine that exits just before the core stop stays in the next set", async () => {
    const ids = [await createProfile("Stays"), await createProfile("Exits first")];
    await launch(ids[0]!);
    await launch(ids[1]!);
    await harness.sessions.get(ids[1]!)!.close();
    await waitFor(() => !harness.sessions.get(ids[1]!), "the engine exit");
    expect(runningRows().map((row) => row.profile_id)).toEqual(ids);

    await harness.service.stop();
    harness = await start(engine);
    expect((await readSet())?.profiles.map((profile) => profile.id)).toEqual(ids);
  });

  it("D2: a Stop all during the stop of a show wins, and the show answers 409 stopped_by_stop_all", async () => {
    const id = await createProfile("Shown");
    await launch(id, "hidden");
    const session = harness.sessions.get(id)!;
    const close = session.close.bind(session);
    let closing = false;
    let releaseClose: () => void = () => undefined;
    const closeGate = new Promise<void>((resolve) => (releaseClose = resolve));
    session.close = async () => {
      closing = true;
      await closeGate;
      await close();
    };
    const show = call(harness.base, "POST", `/api/profiles/${id}/show`, { headers: UI });
    await waitFor(() => closing, "the show to stop the hidden session");

    const ack = await stopAll();
    releaseClose();
    const shown = await show;
    expect(shown.status).toBe(409);
    expect(shown.body.code).toBe("stopped_by_stop_all");
    expect((await endOf(ack.batchId)).counts.done).toBe(1);
    expect(harness.sessions.get(id)).toBeUndefined();
    expect(engine.launches).toHaveLength(1);
  });

  it("D2: a Stop all in a stopping core answers 503 core_stopping and keeps the set and the launch batches", async () => {
    await savedSet(["visible"]);
    const before = await readSet();
    await launch(await createProfile("Runs"));
    harness.batches.runner.shutdown();
    const reply = await call(harness.base, "POST", "/api/running/stop");
    expect(reply.status).toBe(503);
    expect(reply.body.code).toBe("core_stopping");
    expect(await readSet()).toEqual(before);
    expect(runningRows()).toHaveLength(1);
  });

  it("D10, D12: only a launch with the UI header and no token writes a row", async () => {
    const [ui, plain, token, mcp, warmup, show] = [
      await createProfile("Ui"),
      await createProfile("Plain"),
      await createProfile("Token"),
      await createProfile("Mcp"),
      await createProfile("Warmup"),
      await createProfile("Show"),
    ];
    await launch(ui!);
    await launch(plain!, "visible", {});
    await launch(token!, "visible", { ...UI, authorization: "Bearer avp_test" });
    const api = new CoreApi(harness.context);
    await profileLifecycle(harnessLifecycle(harness, api)).launch(mcp!, "visible", true);
    // The warm-up runner launches through the session manager with no origin.
    await harness.sessions.launch(warmup!, { display: "hidden" });
    await launch(show!, "hidden");
    const shown = await call(harness.base, "POST", `/api/profiles/${show}/show`, { headers: UI });
    expect(shown.status).toBe(200);

    expect(runningRows()).toEqual([
      { profile_id: ui, display: "visible" },
      { profile_id: show, display: "visible" },
    ]);
  });

  it("D12: a launch batch with the UI header records each launched item and keeps the origin", async () => {
    const withHeader = [await createProfile("H1"), await createProfile("H2")];
    const without = [await createProfile("N1")];
    const first = (await call<BatchDto>(harness.base, "POST", "/api/batches", {
      body: { action: "launch", profileIds: withHeader, params: { display: "hidden" } },
      headers: UI,
    })).body;
    expect((await endOf(first.id)).params).toEqual({ display: "hidden", origin: "ui" });
    const second = (await call<BatchDto>(harness.base, "POST", "/api/batches", {
      body: { action: "launch", profileIds: without, params: { origin: "ui" } },
    })).body;
    expect((await endOf(second.id)).params).toEqual({ display: "visible" });

    expect(runningRows().map((row) => row.profile_id).sort()).toEqual([...withHeader].sort());
    expect(runningRows().every((row) => row.display === "hidden")).toBe(true);
  });

  it("D10: a UI launch of an ephemeral profile writes no row", async () => {
    const id = (await call<ProfileSummary>(harness.base, "POST", "/api/profiles", { body: { ephemeral: true, deviceProfileId: "dev-desktop" } }))
      .body.id;
    await launch(id);
    expect(harness.sessions.get(id)).toBeDefined();
    expect(runningRows()).toHaveLength(0);
  });

  it("D10: Stop all with 2 UI sessions and 1 MCP session saves 2 and stops all 3", async () => {
    const ids = [await createProfile("U1"), await createProfile("U2"), await createProfile("Agent")];
    await launch(ids[0]!);
    await launch(ids[1]!);
    await new CoreApi(harness.context).launchProfile(ids[2]!, "visible", true, true);

    const ack = await stopAll();
    expect(ack.saved).toBe(2);
    const batch = await endOf(ack.batchId);
    expect(batch.total).toBe(3);
    expect(batch.counts.done).toBe(3);
    expect(harness.sessions.listActive()).toHaveLength(0);
    expect((await readSet())?.profiles.map((profile) => profile.id)).toEqual(ids.slice(0, 2));
  });

  it("D6, D8: Restore launches each profile with its display and no start page, and the set is gone at the start", async () => {
    const ids = await savedSet(["visible", "hidden", "visible"]);
    const spy = vi.spyOn(harness.batches.deps.api, "launchProfile");
    engine.hold = true;
    const reply = await call<RestoreLaunchAck>(harness.base, "POST", "/api/restore-set/launch");
    expect(reply.status).toBe(202);
    expect(await readSet()).toBeNull();
    engine.releaseAll();
    const batch = await endOf(reply.body.batchId);

    expect(batch).toMatchObject({ action: "restore", state: "finished", total: 3 });
    expect(batch.counts.done).toBe(3);
    expect(spy.mock.calls.map((args) => args.slice(0, 5))).toEqual([
      [ids[0], "visible", false, false, "ui"],
      [ids[1], "hidden", false, false, "ui"],
      [ids[2], "visible", false, false, "ui"],
    ]);
    expect(ids.map((id) => harness.sessions.get(id)?.display)).toEqual(["visible", "hidden", "visible"]);
    expect(runningRows()).toHaveLength(3);
  });

  it("D6: Restore skips a running profile with already_running and a trashed one with not_found", async () => {
    const ids = await savedSet(["visible", "visible", "visible"]);
    await launch(ids[0]!, "visible", {});
    expect((await call(harness.base, "DELETE", `/api/profiles/${ids[1]}`)).status).toBe(204);
    expect((await readSet())?.profiles.map((profile) => profile.id)).toEqual([ids[0], ids[2]]);

    const batch = await restore();
    expect(batch.items.map((item) => [item.profileId, item.state, item.code])).toEqual([
      [ids[0], "skipped", "already_running"],
      [ids[1], "skipped", "not_found"],
      [ids[2], "done", null],
    ]);
  });

  it("D7: a restore batch keeps the launch concurrency limit of 2", async () => {
    await savedSet(["visible", "visible", "visible", "visible"]);
    engine.hold = true;
    const reply = await call<RestoreLaunchAck>(harness.base, "POST", "/api/restore-set/launch");
    await waitFor(() => engine.waiting() === 2, "2 held launches");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(engine.waiting()).toBe(2);
    while ((await call<BatchDto>(harness.base, "GET", `/api/batches/${reply.body.batchId}`)).body.state === "running") {
      engine.releaseOne();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(engine.maxInFlight()).toBe(2);
    expect((await endOf(reply.body.batchId)).counts.done).toBe(4);
  });

  it("D7: below 1.5 GiB the restore items stop with low_memory", async () => {
    await savedSet(["visible", "hidden"]);
    freeMemory = 1 * GIB;
    const batch = await restore();
    expect(batch.items[0]).toMatchObject({ state: "failed", code: "low_memory" });
    expect(batch.items[1]).toMatchObject({ state: "skipped", code: "low_memory" });
  });

  it("D8: Retry failed relaunches a failed hidden item hidden", async () => {
    const [id] = await savedSet(["hidden"]);
    engine.refusal = new Error("the engine did not start");
    const failed = await restore();
    expect(failed.items[0]).toMatchObject({ state: "failed" });
    engine.refusal = undefined;

    const retry = await call<BatchDto>(harness.base, "POST", "/api/batches", {
      body: { action: "restore", profileIds: [id], params: failed.params },
      headers: UI,
    });
    expect(retry.status).toBe(201);
    expect((await endOf(retry.body.id)).counts.done).toBe(1);
    expect(harness.sessions.get(id!)?.display).toBe("hidden");
    expect(engine.launches.at(-1)?.display).toBeDefined();
  });

  it("R1: a Stop all during the restore plan answers 409 restore_set_changed and keeps the new set", async () => {
    await savedSet(["visible"]);
    const list = harness.context.profiles.list.bind(harness.context.profiles);
    let planning = false;
    let releasePlan: () => void = () => undefined;
    const planGate = new Promise<void>((resolve) => (releasePlan = resolve));
    vi.spyOn(harness.context.profiles, "list").mockImplementationOnce(async (...args) => {
      planning = true;
      await planGate;
      return list(...args);
    });
    const restoring = call(harness.base, "POST", "/api/restore-set/launch");
    await waitFor(() => planning, "the restore plan");

    const late = await createProfile("Late");
    await launch(late);
    const ack = await stopAll();
    await endOf(ack.batchId);
    const replaced = await readSet();
    releasePlan();
    const reply = await restoring;
    expect(reply.status).toBe(409);
    expect(reply.body.code).toBe("restore_set_changed");
    expect(replaced?.profiles.map((profile) => profile.id)).toEqual([late]);
    expect(await readSet()).toEqual(replaced);
  });

  it("R1: a set whose only profiles are in the trash reads null", async () => {
    const ids = await savedSet(["visible", "hidden"]);
    for (const id of ids) expect((await call(harness.base, "DELETE", `/api/profiles/${id}`)).status).toBe(204);
    expect(harness.runningRecord.rows()).toHaveLength(2);
    expect(await readSet()).toBeNull();
  });

  it("R1: Discard empties the set, a second discard is no error, and Restore then answers 409 no_restore_set", async () => {
    await savedSet(["visible"]);
    expect((await call(harness.base, "DELETE", "/api/restore-set")).status).toBe(204);
    expect(await readSet()).toBeNull();
    expect((await call(harness.base, "DELETE", "/api/restore-set")).status).toBe(204);
    const reply = await call(harness.base, "POST", "/api/restore-set/launch");
    expect(reply.status).toBe(409);
    expect(reply.body.code).toBe("no_restore_set");
  });

  it("R1: the restore batch refuses params with no display for an id", async () => {
    const id = await createProfile("Lone");
    const reply = await call(harness.base, "POST", "/api/batches", { body: { action: "restore", profileIds: [id], params: { profiles: [] } } });
    expect(reply.status).toBe(422);
    expect(reply.body.code).toBe("invalid_params");
  });
});
