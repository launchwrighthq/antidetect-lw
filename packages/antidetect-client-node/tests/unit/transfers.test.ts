// Session.export, Client.importProfile and their fakes.

import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AntidetectError,
  Client,
  ExportFileMissing,
  LiveCopyTorn,
  NotAProfileFile,
  PassphraseTooShort,
  ProfileExists,
  Session,
  WrongPassphrase,
  type BackupJob,
  type ImportPreview,
  type RestoreReport,
} from "../../src/index.ts";
import { FakeClient, FakeSession } from "../../src/testing.ts";
import { Transport } from "../../src/transport.ts";
import { StubDaemon } from "./stub_daemon.ts";

const PASSPHRASE = "correct horse battery";
const START = "/api/profiles/p%201/export";
const JOB = "/api/transfer-jobs/job-1";
const FILE = "/api/transfer-jobs/job-1/file";
const IMPORT = "/api/profiles/import";

function job(state: BackupJob["state"], error: string | null = null): BackupJob {
  return {
    id: "job-1",
    kind: "export",
    profileId: "p 1",
    state,
    bytesDone: 0,
    bytesTotal: 0,
    path: state === "done" ? "/exports/Daily.adprofile" : null,
    size: null,
    error,
    startedAt: "2026-12-23T10:00:00.000Z",
    finishedAt: null,
  };
}

const PREVIEW = { profileId: "p 1", profileName: "Daily", keyKind: "passphrase", clash: { state: "free", existingName: null, running: false } };
const REPORT = { ...PREVIEW, restoredId: "p 1", restoredName: "Daily", onClash: null };

/** The field names of a multipart body, in order. */
function partNames(body: Buffer): string[] {
  return [...body.toString("latin1").matchAll(/Content-Disposition: form-data; name="([^"]+)"/g)].map((match) => match[1] as string);
}

let stub: StubDaemon;
let session: Session;
let client: Client;
let folder: string;

beforeEach(async () => {
  stub = await StubDaemon.start();
  session = new Session(new Transport(stub.url, 5000), "p 1", false);
  client = new Client({ baseUrl: stub.url });
  folder = await mkdtemp(join(tmpdir(), "transfers-test-"));
});

afterEach(async () => {
  await stub.close();
  await rm(folder, { recursive: true, force: true });
});

describe("Session.export", () => {
  it("sends the passphrase, waits for the job and returns it done", async () => {
    stub.route("POST", START, { status: 202, body: { job: job("running") } });
    stub.route("GET", JOB, { body: job("running") });
    stub.route("GET", JOB, { body: job("done") });
    expect(await session.export({ passphrase: PASSPHRASE, includeSecrets: false })).toEqual(job("done"));
    expect(stub.requests.map((request) => `${request.method} ${request.url}`)).toEqual([`POST ${START}`, `GET ${JOB}`, `GET ${JOB}`]);
    expect(JSON.parse(stub.requests[0]!.body.toString("utf8"))).toEqual({ passphrase: PASSPHRASE, includeSecrets: false });
  });

  it("returns the running job without wait, and Client.backupJob reads it", async () => {
    stub.route("POST", START, { status: 202, body: { job: job("running") } });
    stub.route("GET", JOB, { body: job("done") });
    expect(await session.export({ passphrase: PASSPHRASE, wait: false })).toEqual(job("running"));
    expect(await client.backupJob("job-1")).toEqual(job("done"));
    expect(JSON.parse(stub.requests[0]!.body.toString("utf8"))).toEqual({ passphrase: PASSPHRASE, includeSecrets: true });
  });

  it("downloads the file of a done job with mode 0600", async () => {
    stub.route("POST", START, { status: 202, body: { job: job("done") } });
    stub.route("GET", FILE, { raw: Buffer.from("archive bytes"), headers: { "content-type": "application/octet-stream" } });
    const target = join(folder, "Daily.adprofile");
    expect((await session.export({ passphrase: PASSPHRASE, downloadTo: target })).state).toBe("done");
    expect(await readFile(target, "utf8")).toBe("archive bytes");
    if (process.platform !== "win32") expect((await stat(target)).mode & 0o777).toBe(0o600);
    expect(stub.requests.at(-1)?.url).toBe(FILE);
  });

  it("throws ExportFileMissing and leaves no partial file", async () => {
    stub.route("POST", START, { status: 202, body: { job: job("done") } });
    stub.route("GET", FILE, { status: 404, body: { code: "export_file_missing", message: "gone" } });
    const target = join(folder, "Daily.adprofile");
    await expect(session.export({ passphrase: PASSPHRASE, downloadTo: target })).rejects.toBeInstanceOf(ExportFileMissing);
    await expect(stat(target)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses downloadTo without wait before any request", async () => {
    await expect(session.export({ passphrase: PASSPHRASE, wait: false, downloadTo: join(folder, "x") })).rejects.toThrow("downloadTo needs wait");
    expect(stub.requests).toEqual([]);
  });

  it.each([
    ["live_copy_torn: Default/Cookies failed the SQLite check 3 times", LiveCopyTorn, "live_copy_torn"],
    ["the archive could not be written", AntidetectError, "export_failed"],
  ] as const)("throws the error of the code of a failed job: %s", async (error, ErrorClass, code) => {
    stub.route("POST", START, { status: 202, body: { job: job("failed", error) } });
    const thrown = await session.export({ passphrase: PASSPHRASE }).catch((caught: unknown) => caught);
    expect(thrown).toBeInstanceOf(ErrorClass);
    expect(thrown).toMatchObject({ code });
    expect((thrown as Error).message).toContain(`export job job-1 failed: ${error}`);
  });

  it("throws PassphraseTooShort when the core refuses the passphrase", async () => {
    stub.route("POST", START, { status: 422, body: { code: "passphrase_too_short", message: "12 characters or more" } });
    await expect(session.export({ passphrase: "short" })).rejects.toBeInstanceOf(PassphraseTooShort);
  });
});

describe("Client.importProfile", () => {
  it("streams the fields before the file", async () => {
    const archive = join(folder, "Daily.adprofile");
    await writeFile(archive, "encrypted archive");
    stub.route("POST", IMPORT, { status: 201, body: REPORT });
    const report: RestoreReport = await client.importProfile(archive, { passphrase: PASSPHRASE, onClash: "copy" });
    expect(report).toEqual(REPORT);
    const sent = stub.requests[0]!;
    expect(sent.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    expect(partNames(sent.body)).toEqual(["passphrase", "preview", "onClash", "file"]);
    expect(sent.body.toString("latin1")).toContain('filename="Daily.adprofile"');
    expect(sent.body.toString("latin1")).toContain("encrypted archive");
  });

  it("sends the recovery key and returns the preview", async () => {
    const archive = join(folder, "Daily.adbackup");
    await writeFile(archive, "x");
    stub.route("POST", IMPORT, { body: PREVIEW });
    const preview: ImportPreview = await client.importProfile(new URL(`file://${archive}`), { recoveryKey: "AAAA-BBBB", preview: true });
    expect(preview).toEqual(PREVIEW);
    expect(partNames(stub.requests[0]!.body)).toEqual(["recoveryKey", "preview", "file"]);
    expect(stub.requests[0]!.body.toString("latin1")).toContain("\r\n\r\ntrue\r\n");
  });

  it.each([
    [{}, "passphrase or recoveryKey"],
    [{ passphrase: PASSPHRASE, recoveryKey: "K" }, "passphrase or recoveryKey"],
    [{ passphrase: PASSPHRASE, onClash: "merge" as never }, "onClash must be one of"],
  ])("refuses bad options before any request: %o", async (options, message) => {
    const archive = join(folder, "a.adprofile");
    await writeFile(archive, "x");
    await expect(client.importProfile(archive, options)).rejects.toThrow(message);
    expect(stub.requests).toEqual([]);
  });

  it.each([
    [409, "profile_exists", ProfileExists],
    [422, "wrong_passphrase", WrongPassphrase],
  ] as const)("throws the error of a refusal %s %s", async (status, code, ErrorClass) => {
    const archive = join(folder, "a.adprofile");
    await writeFile(archive, "x");
    stub.route("POST", IMPORT, { status, body: { code, message: code } });
    const thrown = await client.importProfile(archive, { passphrase: PASSPHRASE }).catch((caught: unknown) => caught);
    expect(thrown).toBeInstanceOf(ErrorClass);
    expect(thrown).toMatchObject({ status });
  });
});

describe("the transfer fakes", () => {
  it("export, download and import a copy", async () => {
    const fake = new FakeClient();
    const opened = await fake.open("p1");
    const target = join(folder, "p1.adprofile");
    const done = await opened.export({ passphrase: PASSPHRASE, downloadTo: target });
    expect(done.kind).toBe("export");
    expect(await fake.backupJob(done.id)).toEqual(done);
    expect((await fake.importProfile(target, { passphrase: PASSPHRASE, preview: true })).clash.state).toBe("taken");
    await expect(fake.importProfile(target, { passphrase: PASSPHRASE })).rejects.toBeInstanceOf(ProfileExists);
    expect((await fake.importProfile(target, { passphrase: PASSPHRASE, onClash: "copy" })).restoredId).toBe("p1-copy-1");
    expect((await fake.profiles()).map((summary) => summary.id)).toEqual(["p1-copy-1"]);
    expect(opened.calls).toContainEqual(["export", { passphrase: PASSPHRASE, includeSecrets: true, wait: true, timeout: 600000, downloadTo: target }]);
  });

  it("refuse a file that is not a fake export", async () => {
    const other = join(folder, "notes.txt");
    await writeFile(other, "hello");
    await expect(new FakeClient().importProfile(other, { passphrase: PASSPHRASE })).rejects.toBeInstanceOf(NotAProfileFile);
  });

  it("refuse a short passphrase and throw a scripted failed job only with wait", async () => {
    const fake = new FakeSession();
    await expect(fake.export({ passphrase: "short" })).rejects.toBeInstanceOf(PassphraseTooShort);
    fake.answer("export", job("failed", "live_copy_torn: Default/History"));
    await expect(fake.export({ passphrase: PASSPHRASE })).rejects.toBeInstanceOf(LiveCopyTorn);
    expect((await fake.export({ passphrase: PASSPHRASE, wait: false })).state).toBe("failed");
  });
});
