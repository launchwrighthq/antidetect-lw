// The per-user engine socket folder (agent-control spec 2.2, R2).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmod, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  ensureSocketFolder,
  prepareSocketPath,
  SocketFolderError,
  socketFolderPath,
  type SocketHost,
} from "../src/index.ts";

const uid = process.getuid ? process.getuid() : -1;
const posix = process.platform !== "win32";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "antidetect-sock-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function host(overrides: Partial<SocketHost>): SocketHost {
  return { platform: "linux", uid: 1234, runtimeDir: undefined, tmpDir: "/tmp", ...overrides };
}

describe("socketFolderPath", () => {
  it("uses XDG_RUNTIME_DIR when it is set", () => {
    expect(socketFolderPath(host({ runtimeDir: "/run/user/1234" }))).toBe("/run/user/1234/antidetect-lw");
  });

  it("falls back to a uid folder under the temp dir", () => {
    expect(socketFolderPath(host({}))).toBe("/tmp/antidetect-lw-1234");
  });
});

describe.skipIf(!posix)("ensureSocketFolder", () => {
  it("creates a missing folder with mode 0700", async () => {
    const folder = join(root, "antidetect-lw");
    await ensureSocketFolder(folder, uid);
    const stats = await stat(folder);
    expect(stats.isDirectory()).toBe(true);
    expect(stats.mode & 0o777).toBe(0o700);
  });

  it("keeps an existing 0700 folder", async () => {
    await ensureSocketFolder(root, uid);
    await chmod(root, 0o700);
    await ensureSocketFolder(root, uid);
    expect((await stat(root)).mode & 0o777).toBe(0o700);
  });

  it("repairs the mode of a folder the user owns", async () => {
    await chmod(root, 0o755);
    await ensureSocketFolder(root, uid);
    expect((await stat(root)).mode & 0o777).toBe(0o700);
  });

  it("refuses a folder owned by another uid", async () => {
    await chmod(root, 0o700);
    await expect(ensureSocketFolder(root, uid + 1)).rejects.toThrow(SocketFolderError);
    await expect(ensureSocketFolder(root, uid + 1)).rejects.toThrow(/owned by uid/);
    expect((await stat(root)).mode & 0o777).toBe(0o700);
  });

  it("refuses a path that is a file", async () => {
    const file = join(root, "antidetect-lw");
    await writeFile(file, "");
    await expect(ensureSocketFolder(file, uid)).rejects.toThrow(/is not a folder/);
  });

  it("refuses a symlink to a folder", async () => {
    const link = join(root, "link");
    await symlink(root, link);
    await expect(ensureSocketFolder(link, uid)).rejects.toThrow(/is not a folder/);
  });
});

describe("prepareSocketPath", () => {
  it.skipIf(!posix)("puts the socket in the per-user folder", async () => {
    const socketPath = await prepareSocketPath(host({ uid, runtimeDir: root }));
    expect(dirname(socketPath)).toBe(join(root, "antidetect-lw"));
    expect(socketPath.endsWith(".sock")).toBe(true);
    expect((await stat(dirname(socketPath))).mode & 0o777).toBe(0o700);
  });

  it("keeps a named pipe on Windows and creates no folder", async () => {
    const socketPath = await prepareSocketPath(host({ platform: "win32", runtimeDir: join(root, "none") }));
    expect(socketPath.startsWith("\\\\.\\pipe\\antidetect-lw-")).toBe(true);
    await expect(stat(join(root, "none"))).rejects.toThrow();
  });
});
