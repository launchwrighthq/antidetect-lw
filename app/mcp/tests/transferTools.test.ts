// export_profile and import_profile in the dispatcher with a fake backup port:
// the arguments each tool hands the port, the agent guard, and the codes it
// passes on. The core test mcpTransferTools.test.ts runs them over the real core.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BackupToolJob } from "@antidetect/contracts";
import { createToolDispatcher, ToolError, type BackupPort, type ProfileLifecyclePort } from "../src/index.ts";
import { fakeController, resolverFor } from "./fakeController.ts";

const PASSPHRASE = "correct horse battery";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function exportJob(profileId: string): BackupToolJob {
  return {
    id: `export-${profileId}`,
    kind: "export",
    profileId,
    state: "running",
    bytesDone: 0,
    bytesTotal: 0,
    path: null,
    size: null,
    error: null,
    startedAt: "2026-12-23T10:00:00.000Z",
    finishedAt: null,
  };
}

type PortCall = [method: string, ...rest: unknown[]];

interface FakePort extends BackupPort {
  calls: PortCall[];
  refusal?: Error;
  // The archived profile id of the file and whether a profile holds it.
  archived: { profileId: string; taken: boolean };
}

function fakePort(): FakePort {
  const port: FakePort = {
    calls: [],
    archived: { profileId: "s1", taken: true },
    backUp: async () => {
      throw new Error("backupTools.test.ts covers backup_profile");
    },
    list: async () => [],
    job: async () => {
      throw new Error("backupTools.test.ts covers backup_job");
    },
    async exportProfile(profileId, request) {
      port.calls.push(["exportProfile", profileId, request]);
      if (port.refusal) throw port.refusal;
      return exportJob(profileId);
    },
    async importFile(path, request) {
      port.calls.push(["importFile", path, request]);
      if (port.refusal) throw port.refusal;
      const preview = { profileId: port.archived.profileId, clash: { state: port.archived.taken ? ("taken" as const) : ("free" as const) } };
      return request.preview ? preview : { ...preview, restoredId: request.onClash === "copy" ? "copy-1" : port.archived.profileId };
    },
  };
  return port;
}

// One running profile r1, the profile of a call with no profile, and one stopped profile s1.
const profiles: ProfileLifecyclePort = {
  find(profile) {
    if (profile === "s1" || profile === "Stopped") return { id: "s1", name: "Stopped" };
    if (profile === "r1" || profile === "Running") return { id: "r1", name: "Running" };
    throw new ToolError("invalid_argument", `no profile "${profile}"`);
  },
  launch: async () => ({ display: "visible", startPagesOpened: 0 }),
  stop: async () => {},
  focus: async (id) => ({ id, display: "visible" }),
  show: async () => ({ display: "visible", restarted: false }),
  hide: async () => ({ display: "hidden" }),
  delete: async () => ({ trashed: true }),
};

function dispatcherWith(port: BackupPort, options: { denied?: ReadonlySet<string>; launched?: boolean } = {}) {
  const launched = options.launched ?? true;
  const denied = options.denied ?? new Set<string>();
  return createToolDispatcher(resolverFor(launched ? [{ id: "r1", name: "Running", controller: fakeController(), focused: true }] : []), {
    profiles,
    backups: port,
    agentGuard: (profileId) => (denied.has(profileId) ? { profileName: profileId } : undefined),
  });
}

describe("export_profile", () => {
  it("exports the named profile, stopped or running, and the profile of the call without one", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port);
    expect((await dispatcher.call("export_profile", { profile: "Stopped", passphrase: PASSPHRASE })).structuredContent).toEqual({ job: exportJob("s1") });
    expect((await dispatcher.call("export_profile", { passphrase: PASSPHRASE, includeSecrets: false })).structuredContent).toEqual({ job: exportJob("r1") });
    expect(port.calls).toEqual([
      ["exportProfile", "s1", { passphrase: PASSPHRASE, includeSecrets: true }],
      ["exportProfile", "r1", { passphrase: PASSPHRASE, includeSecrets: false }],
    ]);
  });

  it("answers invalid_argument for no match and agents_not_allowed for a locked profile, before any export", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port, { denied: new Set(["s1"]) });
    expect(text(await dispatcher.call("export_profile", { profile: "Gamma", passphrase: PASSPHRASE }))).toBe('invalid_argument: no profile "Gamma"');
    expect(text(await dispatcher.call("export_profile", { profile: "s1", passphrase: PASSPHRASE }))).toMatch(/^agents_not_allowed: /);
    expect(text(await dispatcher.call("export_profile", { profile: "s1" }))).toBe("passphrase must be a string");
    expect(port.calls).toEqual([]);
  });

  it("passes on each export code of the core and keeps the passphrase out of the error", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port);
    for (const code of ["passphrase_too_short", "profile_busy", "profile_ephemeral"]) {
      port.refusal = coded(code, "refused");
      const answer = text(await dispatcher.call("export_profile", { profile: "s1", passphrase: PASSPHRASE }));
      expect(answer).toBe(`${code}: refused`);
      expect(answer).not.toContain(PASSPHRASE);
      await expect(dispatcher.run("export_profile", { profile: "s1", passphrase: PASSPHRASE })).rejects.toMatchObject({ code });
    }
  });
});

describe("import_profile", () => {
  let dir: string;
  let file: string;

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "antidetect-mcp-import-")));
    file = join(dir, "shop.adprofile");
    await writeFile(file, "archive bytes");
    await mkdir(join(dir, "folder"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("previews the file with no profile launched and writes nothing", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port, { launched: false });
    const answer = await dispatcher.call("import_profile", { path: file, passphrase: PASSPHRASE, preview: true });
    expect(answer.structuredContent).toEqual({ profileId: "s1", clash: { state: "taken" } });
    expect(port.calls).toEqual([["importFile", file, { key: { passphrase: PASSPHRASE }, preview: true, onClash: null }]]);
  });

  it("imports a copy with the passphrase or the recovery key, with no guard on the existing profile", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port, { denied: new Set(["s1"]) });
    expect((await dispatcher.call("import_profile", { path: file, passphrase: PASSPHRASE, onClash: "copy" })).structuredContent).toMatchObject({ restoredId: "copy-1" });
    expect((await dispatcher.call("import_profile", { path: file, recoveryKey: "AAAA-BBBB", onClash: "copy" })).structuredContent).toMatchObject({ restoredId: "copy-1" });
    expect(port.calls).toEqual([
      ["importFile", file, { key: { passphrase: PASSPHRASE }, preview: false, onClash: "copy" }],
      ["importFile", file, { key: { recoveryKey: "AAAA-BBBB" }, preview: false, onClash: "copy" }],
    ]);
  });

  it("replaces a profile that allows agents after a preview names it", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port, { denied: new Set(["r1"]) });
    expect((await dispatcher.call("import_profile", { path: file, passphrase: PASSPHRASE, onClash: "replace" })).structuredContent).toMatchObject({ restoredId: "s1" });
    expect(port.calls).toEqual([
      ["importFile", file, { key: { passphrase: PASSPHRASE }, preview: true, onClash: null }],
      ["importFile", file, { key: { passphrase: PASSPHRASE }, preview: false, onClash: "replace" }],
    ]);
  });

  it("refuses a replace over a profile that does not allow agents, and lets the HTTP form through", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port, { denied: new Set(["s1"]) });
    const args = { path: file, passphrase: PASSPHRASE, onClash: "replace" };
    expect(text(await dispatcher.call("import_profile", args))).toMatch(/^agents_not_allowed: profile "s1" \(s1\)/);
    expect(port.calls).toEqual([["importFile", file, { key: { passphrase: PASSPHRASE }, preview: true, onClash: null }]]);
    expect((await dispatcher.run("import_profile", args)).structuredContent).toMatchObject({ restoredId: "s1" });
  });

  it("imports an absent id with replace and needs no guard", async () => {
    const port = fakePort();
    port.archived = { profileId: "s1", taken: false };
    const dispatcher = dispatcherWith(port, { denied: new Set(["s1"]) });
    expect((await dispatcher.call("import_profile", { path: file, passphrase: PASSPHRASE, onClash: "replace" })).structuredContent).toMatchObject({ restoredId: "s1" });
  });

  it("refuses a relative path, a missing path and a folder before the port reads", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port);
    expect(text(await dispatcher.call("import_profile", { path: "shop.adprofile", passphrase: PASSPHRASE }))).toMatch(/^invalid_paths: /);
    expect(text(await dispatcher.call("import_profile", { path: join(dir, "gone.adprofile"), passphrase: PASSPHRASE }))).toMatch(/^not_a_file: /);
    expect(text(await dispatcher.call("import_profile", { path: join(dir, "folder"), passphrase: PASSPHRASE }))).toMatch(/^not_a_file: /);
    expect(port.calls).toEqual([]);
  });

  it("answers invalid_argument for both keys, no key and a wrong onClash, with no key in the message", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port);
    for (const args of [
      { path: file, passphrase: PASSPHRASE, recoveryKey: "AAAA-BBBB" },
      { path: file },
      { path: file, passphrase: PASSPHRASE, onClash: "merge" },
      { path: file, passphrase: 42 },
    ]) {
      const answer = text(await dispatcher.call("import_profile", args));
      expect(answer, JSON.stringify(args)).toMatch(/^invalid_argument: /);
      expect(answer).not.toContain(PASSPHRASE);
      expect(answer).not.toContain("AAAA-BBBB");
    }
    expect(port.calls).toEqual([]);
  });

  it("passes on each import code of the core", async () => {
    const port = fakePort();
    const dispatcher = dispatcherWith(port);
    for (const code of ["profile_exists", "wrong_passphrase", "not_a_profile_file", "archive_damaged", "engine_too_old", "disk_full"]) {
      port.refusal = coded(code, "refused");
      expect(text(await dispatcher.call("import_profile", { path: file, passphrase: PASSPHRASE }))).toBe(`${code}: refused`);
      await expect(dispatcher.run("import_profile", { path: file, passphrase: PASSPHRASE })).rejects.toMatchObject({ code });
    }
  });
});
