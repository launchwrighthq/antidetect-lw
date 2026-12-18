import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CdpPipe } from "../src/cdpPipe.ts";
import { childProcessSpawner, commandEnv } from "../src/processSpawner.ts";

describe("commandEnv", () => {
  const inherited = { PATH: "/usr/bin", DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", HOME: "/home/user" };

  it("inherits the host environment unchanged when the command sets nothing", () => {
    expect(commandEnv({ file: "x", args: [] }, inherited)).toBeUndefined();
  });

  it("removes the unset variables, then adds the command's own", () => {
    const env = commandEnv(
      { file: "x", args: [], env: { WAYLAND_DISPLAY: "/run/user/1000/antidetect-hidden-1" }, unsetEnv: ["DISPLAY", "WAYLAND_DISPLAY"] },
      inherited,
    );
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/user", WAYLAND_DISPLAY: "/run/user/1000/antidetect-hidden-1" });
    expect(inherited.DISPLAY).toBe(":0");
  });
});

describe("childProcessSpawner", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "spawner-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes stdout and stderr to the log file without the unset variables", async () => {
    process.env.ANTIDETECT_SPAWNER_TEST = "inherited";
    try {
      const logPath = join(dir, "child.log");
      const child = childProcessSpawner().spawn({
        file: "/bin/sh",
        args: ["-c", 'echo "unset=${ANTIDETECT_SPAWNER_TEST-gone} added=$ADDED"; echo err >&2'],
        env: { ADDED: "yes" },
        unsetEnv: ["ANTIDETECT_SPAWNER_TEST"],
        logPath,
      });
      expect(await child.exited).toEqual({ code: 0, signal: null });
      expect(readFileSync(logPath, "utf8")).toBe("unset=gone added=yes\nerr\n");
    } finally {
      delete process.env.ANTIDETECT_SPAWNER_TEST;
    }
  });

  // The child answers each NUL-framed message on fd 3 with "echo:" and the
  // message on fd 4, and exits when fd 3 closes, as Chrome does.
  const ECHO_CHILD = [
    "const fs = require('node:fs');",
    "const out = fs.createWriteStream(null, { fd: 4 });",
    "let pending = '';",
    "fs.createReadStream(null, { fd: 3 }).on('data', (chunk) => {",
    "  pending += chunk.toString('utf8');",
    "  const parts = pending.split('\\0'); pending = parts.pop();",
    "  for (const part of parts) out.write('echo:' + part + '\\0');",
    "}).on('end', () => out.end(() => process.exit(0)));",
  ].join("\n");

  it("opens fds 3 and 4 as the DevTools pipe of a command with cdpPipe (2.3)", { timeout: 15_000 }, async () => {
    const logPath = join(dir, "child.log");
    const child = childProcessSpawner().spawn({ file: process.execPath, args: ["-e", ECHO_CHILD], logPath, cdpPipe: true });
    expect(child.cdpStreams).toBeDefined();
    const pipe = new CdpPipe(child.cdpStreams!);
    const replies: string[] = [];
    const two = new Promise<void>((resolve) =>
      pipe.onMessage((message) => {
        replies.push(message);
        if (replies.length === 2) resolve();
      }),
    );
    pipe.send('{"id":1,"method":"Browser.getVersion"}');
    pipe.send('{"id":2,"params":{"text":"é"}}');
    await two;
    expect(replies).toEqual(['echo:{"id":1,"method":"Browser.getVersion"}', 'echo:{"id":2,"params":{"text":"é"}}']);
    pipe.close();
    expect(await child.exited).toEqual({ code: 0, signal: null });
    await pipe.closed;
    expect(readFileSync(logPath, "utf8")).toBe("");
  });

  it("opens no pipe without cdpPipe", async () => {
    const child = childProcessSpawner().spawn({ file: "/bin/sh", args: ["-c", "exit 0"] });
    expect(child.cdpStreams).toBeUndefined();
    await child.exited;
  });
});
