// backup_profile, list_backups and backup_job in the dispatcher (live-backup
// spec 2.6, D6): the profile each tool hands the backup port, with and without
// the profile argument, the agent guard, and the codes it passes on. The core
// test mcpBackupTools.test.ts runs the same tools over the real backup service.

import { describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { BACKUP_TOOL_NAMES, type BackupToolEntry, type BackupToolJob } from "@antidetect/contracts";
import { createToolDispatcher, ToolError, type BackupPort, type ProfileLifecyclePort } from "../src/index.ts";
import { fakeController, resolverFor } from "./fakeController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function job(profileId: string, state: BackupToolJob["state"] = "running"): BackupToolJob {
  return {
    id: `job-${profileId}`,
    kind: "backup",
    profileId,
    state,
    bytesDone: 0,
    bytesTotal: 0,
    path: null,
    size: null,
    error: null,
    startedAt: "2026-12-15T10:00:00.000Z",
    finishedAt: null,
  };
}

const ENTRY: BackupToolEntry = {
  id: "backup-1",
  profileId: "s1",
  profileName: "Stopped",
  kind: "manual",
  live: false,
  size: 2048,
  createdAt: "2026-12-15T09:00:00.000Z",
};

interface RecordingPort extends BackupPort {
  calls: string[][];
  refusal?: Error;
}

function recordingPort(): RecordingPort {
  const port: RecordingPort = {
    calls: [],
    async backUp(profileId) {
      port.calls.push(["backUp", profileId]);
      if (port.refusal) throw port.refusal;
      return job(profileId);
    },
    async list(profileId) {
      port.calls.push(["list", profileId]);
      return [{ ...ENTRY, profileId }];
    },
    async job(jobId) {
      port.calls.push(["job", jobId]);
      if (jobId !== "job-s1" && jobId !== "job-r1") throw coded("not_found", `no transfer job ${jobId}`);
      return job(jobId.slice(4), "done");
    },
    exportProfile: async () => {
      throw new Error("transferTools.test.ts covers export_profile");
    },
    importFile: async () => {
      throw new Error("transferTools.test.ts covers import_profile");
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

function dispatcherWith(port: BackupPort | undefined, denied: ReadonlySet<string> = new Set()) {
  return createToolDispatcher(resolverFor([{ id: "r1", name: "Running", controller: fakeController(), focused: true }]), {
    profiles,
    ...(port ? { backups: port } : {}),
    agentGuard: (profileId) => (denied.has(profileId) ? { profileName: profileId } : undefined),
  });
}

describe("backup tools", () => {
  it("backup_profile backs up the named profile, stopped or running, and the profile of the call without one", async () => {
    const port = recordingPort();
    const dispatcher = dispatcherWith(port);
    expect((await dispatcher.call("backup_profile", { profile: "Stopped" })).structuredContent).toEqual({ job: job("s1") });
    expect((await dispatcher.call("backup_profile", {})).structuredContent).toEqual({ job: job("r1") });
    expect(text(await dispatcher.call("backup_profile", { profile: "Gamma" }))).toBe('invalid_argument: no profile "Gamma"');
    expect(port.calls).toEqual([
      ["backUp", "s1"],
      ["backUp", "r1"],
    ]);
  });

  it("list_backups lists the backups of the named profile or of the profile of the call", async () => {
    const port = recordingPort();
    const dispatcher = dispatcherWith(port);
    expect((await dispatcher.call("list_backups", { profile: "s1" })).structuredContent).toEqual({ backups: [ENTRY] });
    expect((await dispatcher.call("list_backups", {})).structuredContent).toEqual({ backups: [{ ...ENTRY, profileId: "r1" }] });
    expect(port.calls).toEqual([
      ["list", "s1"],
      ["list", "r1"],
    ]);
  });

  it("backup_job answers the job and needs its id", async () => {
    const port = recordingPort();
    const dispatcher = dispatcherWith(port);
    expect((await dispatcher.call("backup_job", { job: "job-s1" })).structuredContent).toEqual(job("s1", "done"));
    expect(text(await dispatcher.call("backup_job", { job: "job-none" }))).toBe("not_found: no transfer job job-none");
    expect(text(await dispatcher.call("backup_job", {}))).toBe("job must be a string");
  });

  it("passes on each backup error code of the core", async () => {
    const port = recordingPort();
    const dispatcher = dispatcherWith(port);
    for (const code of ["profile_busy", "profile_ephemeral", "disk_full"]) {
      port.refusal = coded(code, "refused");
      expect(text(await dispatcher.call("backup_profile", { profile: "s1" }))).toBe(`${code}: refused`);
      await expect(dispatcher.run("backup_profile", { profile: "s1" })).rejects.toMatchObject({ code });
    }
  });

  it("refuses a profile whose Allow agents switch is off, also through the job it names", async () => {
    const port = recordingPort();
    const dispatcher = dispatcherWith(port, new Set(["s1"]));
    for (const [name, args] of [
      ["backup_profile", { profile: "s1" }],
      ["list_backups", { profile: "Stopped" }],
      ["backup_job", { job: "job-s1" }],
    ] as const) {
      expect(text(await dispatcher.call(name, args)), name).toMatch(/^agents_not_allowed: /);
    }
    expect(port.calls.filter(([call]) => call !== "job")).toEqual([]);
    expect((await dispatcher.call("backup_job", { job: "job-r1" })).structuredContent).toEqual(job("r1", "done"));
  });

  it("answers backups_unavailable on a server with no backup service", async () => {
    const dispatcher = dispatcherWith(undefined);
    for (const name of BACKUP_TOOL_NAMES) {
      expect(dispatcher.has(name), name).toBe(true);
      expect(text(await dispatcher.call(name, { job: "job-s1" }))).toMatch(/^backups_unavailable: /);
    }
  });
});
