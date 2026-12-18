// The launcher a profile's desktop entry runs (spec R59, A28). It posts the
// launch to the core and exits 0 on success or "already running", 1 otherwise.
// PATH points at an empty folder so a failing case shows no real notification.

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../bin/launch-profile.mjs", import.meta.url));

interface Run {
  code: number | null;
  stderr: string;
}

async function runLauncher(coreUrl: string): Promise<Run> {
  const emptyPath = await mkdtemp(join(tmpdir(), "launcher-path-"));
  try {
    return await new Promise<Run>((resolve, reject) => {
      const child = spawn(process.execPath, [SCRIPT, "p1", coreUrl], { env: { PATH: emptyPath } });
      let stderr = "";
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stderr }));
    });
  } finally {
    await rm(emptyPath, { recursive: true, force: true });
  }
}

function fakeCore(status: number, body: string, seen: string[]): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.writeHead(status, { "content-type": "application/json" }).end(body);
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    }),
  );
}

describe("launch-profile.mjs", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) await new Promise((resolve) => server!.close(resolve));
    server = undefined;
  });

  it("posts the launch and exits 0", async () => {
    const seen: string[] = [];
    const core = await fakeCore(200, '{"sessionId":"s1"}', seen);
    server = core.server;
    const run = await runLauncher(core.url);
    expect(run.code).toBe(0);
    expect(seen).toEqual(["POST /api/profiles/p1/launch"]);
  });

  it("treats an already running profile as success", async () => {
    const core = await fakeCore(409, '{"message":"profile p1 is already running"}', []);
    server = core.server;
    expect((await runLauncher(core.url)).code).toBe(0);
  });

  it("exits 1 with the core's reason when the launch fails", async () => {
    const core = await fakeCore(404, '{"message":"no profile p1"}', []);
    server = core.server;
    const run = await runLauncher(core.url);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("The profile did not start: no profile p1");
  });

  it("exits 1 and names the app when the core does not answer", async () => {
    const core = await fakeCore(200, "{}", []);
    const url = core.url;
    await new Promise((resolve) => core.server.close(resolve));
    const run = await runLauncher(url);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("The app is not running at");
  });
});
