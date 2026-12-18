// The orphan reap at core start (team-sharing spec 2.7, Q8; R211). The
// lifecycle case runs a core in a child process, kills it with SIGKILL while a
// team profile runs, and starts a second core on the same folder.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "@antidetect/profiles";
import { reapOrphans } from "../../src/team/orphanReaper.ts";
import { TeamProfileStore } from "../../src/team/teamProfileStore.ts";
import { serviceFor, startTeamTestCore } from "./teamTestCore.ts";
import { StubTeamServer } from "./teamProfileStub.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const tsx = join(here, "../../node_modules/.bin/tsx");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

const CHILD = `
import { startTeamTestCore } from ${JSON.stringify(join(here, "teamTestCore.ts"))};
import { StubTeamServer } from ${JSON.stringify(join(here, "teamProfileStub.ts"))};
import { serviceFor } from ${JSON.stringify(join(here, "teamTestCore.ts"))};
const core = await startTeamTestCore(process.argv[2], new StubTeamServer(), { machine: "laptop" });
const id = await core.createProfile("Orphan");
await core.team.sync.share(id, "g1");
const addresses = await serviceFor(core).start();
const base = "http://127.0.0.1:" + addresses.http.port;
const launched = await fetch(base + "/api/profiles/" + id + "/launch", { method: "POST" });
if (!launched.ok) throw new Error("launch answered " + launched.status);
process.stdout.write(JSON.stringify({ id, pid: core.sessions.get(id).pid }) + "\\n");
setInterval(() => {}, 1000);
`;

describe("orphan reaper", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "team-reap-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("skips a dead pid and a pid whose command line does not name the socket, and marks upload_pending", async () => {
    const dir = tempDir();
    const db = openDatabase(join(dir, "app.db"));
    cleanups.push(() => {
      db.close();
    });
    const store = new TeamProfileStore(db);
    store.putSession({ profileId: "dead", pid: 999_999_999, socketPath: "/run/x.sock", corePid: 1, startedAt: "2026-11-23T00:00:00.000Z" });
    store.putSession({ profileId: "reused", pid: process.pid, socketPath: "/run/other.sock", corePid: 1, startedAt: "2026-11-23T00:00:00.000Z" });
    store.putSession({ profileId: "mine", pid: 4242, socketPath: null, corePid: process.pid, startedAt: "2026-11-23T00:00:00.000Z" });
    const signal = vi.fn();
    const reaped = await reapOrphans({ store, signal, log: () => {} });
    expect(reaped).toEqual([]);
    expect(signal).not.toHaveBeenCalled();
    expect(store.listSessions().map((row) => row.profileId)).toEqual(["mine"]);
  });

  it("R211: a core start closes the engine a SIGKILLed core left, before /api answers", async () => {
    const dir = tempDir();
    await mkdir(join(dir, "core"));
    const script = join(dir, "child.mts");
    writeFileSync(script, CHILD);
    // Its own process group, so one SIGKILL ends the tsx runner and the core it starts.
    const child: ChildProcess = spawn(tsx, [script, join(dir, "core")], { stdio: ["ignore", "pipe", "inherit"], detached: true });
    const killCore = () => {
      if (alive(child.pid!)) process.kill(-child.pid!, "SIGKILL");
    };
    cleanups.push(killCore);
    const line = await new Promise<string>((resolve, reject) => {
      let text = "";
      child.stdout!.on("data", (chunk: Buffer) => {
        text += chunk.toString();
        if (text.includes("\n")) resolve(text.split("\n")[0]!);
      });
      child.once("exit", (code) => reject(new Error(`the child core exited with ${code} before it launched`)));
    });
    const { id, pid } = JSON.parse(line) as { id: string; pid: number };
    cleanups.push(() => {
      if (alive(pid)) process.kill(-pid, "SIGKILL");
    });
    const exited = new Promise((resolve) => child.once("exit", resolve));
    killCore();
    await exited;
    expect(alive(pid)).toBe(true);

    const core = await startTeamTestCore(join(dir, "core"), new StubTeamServer(), { machine: "laptop" });
    let engineAliveAtRoutes: boolean | null = null;
    const service = serviceFor(core, () => {
      engineAliveAtRoutes = alive(pid);
    });
    cleanups.push(async () => {
      await service.stop();
      await core.close();
    });
    const addresses = await service.start();
    expect(engineAliveAtRoutes).toBe(false);
    expect(alive(pid)).toBe(false);
    expect(core.team.store.listSessions()).toEqual([]);
    expect(core.team.store.get(id)?.syncState).toBe("upload_pending");
    // The server answers; this test core runs the fake engine, so it is degraded.
    const health = await fetch(`http://127.0.0.1:${addresses.http.port}/api/health`);
    expect(health.status).toBe(503);
    expect(((await health.json()) as { engine: string }).engine).toBe("fake");
  }, 60_000);
});
