import { describe, expect, it, vi } from "vitest";
import { CoreApiError, HttpCoreClient, PREVIEW_SLICE_BYTES } from "../src/api/client.ts";

type FetchArgs = [input: string, init?: RequestInit];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setup(body: unknown = {}, status = 200) {
  const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () => jsonResponse(body, status));
  const client = new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
  const call = () => fetchImpl.mock.calls[0] as FetchArgs;
  return { client, call };
}

const job = { id: "job-1", kind: "export", state: "running" };

describe("HttpCoreClient transfer routes (profile-backup-transfer 2.13)", () => {
  it("starts an export with the passphrase body and unwraps the job", async () => {
    const { client, call } = setup({ job }, 202);
    expect(await client.exportProfile("p 1", { passphrase: "correct horse battery", includeSecrets: true })).toEqual(job);

    const [url, init] = call();
    expect(url).toBe("/api/profiles/p%201/export");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ passphrase: "correct horse battery", includeSecrets: true });
  });

  it("reads the export size estimate from GET /api/profiles/:id/export-size", async () => {
    const { client, call } = setup({ totalFileSize: 143_000_000 });
    expect(await client.getExportSize("p1")).toBe(143_000_000);
    expect(call()[0]).toBe("/api/profiles/p1/export-size");
    expect(call()[1]?.method).toBe("GET");
  });

  it("reads a job from GET /api/transfer-jobs/:id", async () => {
    const { client, call } = setup(job);
    expect(await client.getTransferJob("job-1")).toEqual(job);
    expect(call()[0]).toBe("/api/transfer-jobs/job-1");
    expect(call()[1]?.method).toBe("GET");
  });

  it("starts a backup with an empty POST and unwraps the job", async () => {
    const { client, call } = setup({ job: { ...job, kind: "backup" } }, 202);
    expect((await client.backUpProfile("p1")).kind).toBe("backup");
    expect(call()[0]).toBe("/api/profiles/p1/backups");
    expect(call()[1]?.method).toBe("POST");
    expect(call()[1]?.body).toBeUndefined();
  });

  it("lists the backups of one profile or of all", async () => {
    const one = setup([]);
    await one.client.listBackups("p 1");
    expect(one.call()[0]).toBe("/api/backups?profileId=p%201");

    const all = setup([]);
    await all.client.listBackups();
    expect(all.call()[0]).toBe("/api/backups");
  });

  it("reads the preview of a backup", async () => {
    const { client, call } = setup({ profileName: "X" });
    await client.getBackupPreview("b-1");
    expect(call()[0]).toBe("/api/backups/b-1");
    expect(call()[1]?.method).toBe("GET");
  });

  it("restores a backup with the clash choice", async () => {
    const { client, call } = setup({ restoredId: "p1" }, 201);
    await client.restoreBackup("b-1", "replace");
    expect(call()[0]).toBe("/api/backups/b-1/restore");
    expect(call()[1]?.method).toBe("POST");
    expect(JSON.parse(call()[1]?.body as string)).toEqual({ onClash: "replace" });
  });

  it("deletes a backup and reads the 204 as empty", async () => {
    const { client, call } = setup(null, 204);
    expect(await client.deleteBackup("b-1")).toBeUndefined();
    expect(call()[0]).toBe("/api/backups/b-1");
    expect(call()[1]?.method).toBe("DELETE");
  });

  it("reads the recovery key from POST /api/backups/recovery-key", async () => {
    const { client, call } = setup({ recoveryKey: "7KQ2-M9XD" });
    expect(await client.getRecoveryKey()).toBe("7KQ2-M9XD");
    expect(call()[0]).toBe("/api/backups/recovery-key");
    expect(call()[1]?.method).toBe("POST");
  });
});

describe("HttpCoreClient import (profile-backup-transfer 2.13, D12)", () => {
  function bigFile(): File {
    return new File([new Uint8Array(PREVIEW_SLICE_BYTES + 4096)], "shopper.adprofile");
  }

  it("previews with the key fields first, preview=true, then only the first 8 MiB", async () => {
    const { client, call } = setup({ profileName: "Shopper-US-01" });
    await client.previewImport(bigFile(), { passphrase: "correct horse battery" });

    const [url, init] = call();
    expect(url).toBe("/api/profiles/import");
    expect(init?.method).toBe("POST");
    const form = init?.body as FormData;
    expect([...form.keys()]).toEqual(["passphrase", "preview", "file"]);
    expect(form.get("passphrase")).toBe("correct horse battery");
    expect(form.get("preview")).toBe("true");
    expect((form.get("file") as Blob).size).toBe(PREVIEW_SLICE_BYTES);
    expect(PREVIEW_SLICE_BYTES).toBe(8 * 1024 * 1024);
  });

  it("imports the whole file with the recovery key and the clash choice before it", async () => {
    const { client, call } = setup({ restoredId: "p1" }, 201);
    const file = bigFile();
    await client.importProfile(file, { recoveryKey: "7KQ2-M9XD" }, "copy");

    const form = call()[1]?.body as FormData;
    expect([...form.keys()]).toEqual(["recoveryKey", "onClash", "file"]);
    expect(form.get("onClash")).toBe("copy");
    expect((form.get("file") as File).size).toBe(file.size);
  });

  it("sends no onClash field when none is given", async () => {
    const { client, call } = setup({ restoredId: "p1" }, 201);
    await client.importProfile(new File(["x"], "a.adprofile"), { passphrase: "correct horse battery" });

    const form = call()[1]?.body as FormData;
    expect([...form.keys()]).toEqual(["passphrase", "file"]);
  });

  it("exposes the code and the extra fields of an error body", async () => {
    const preview = { profileName: "Shopper-US-01" };
    const { client } = setup({ message: "a profile with this id exists", code: "profile_exists", preview }, 409);

    const error = await client.importProfile(new File(["x"], "a.adprofile"), { passphrase: "p" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CoreApiError);
    expect(error).toMatchObject({ status: 409, code: "profile_exists", message: "a profile with this id exists" });
    expect((error as CoreApiError).fields.preview).toEqual(preview);
  });

  it("leaves the code null and the fields empty for a message-only error", async () => {
    const { client } = setup({ message: "boom" }, 500);
    const error = (await client.getTransferJob("j").catch((caught: unknown) => caught)) as CoreApiError;
    expect(error.code).toBeNull();
    expect(error.fields).toEqual({});
  });
});
