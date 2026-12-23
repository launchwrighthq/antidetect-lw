// FakeClient: the Client signatures on scripted state (python-client spec 2.7, cookie-import-export
// spec 2.11). It hands out the given FakeSessions in order, then fresh ones. A profile runs while a
// session handed out for it is open. pendingCookies holds the import of a stopped profile, which
// the next open of that profile writes into its session jar.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { checkChoice, EXPORT_FORMATS, IMPORT_FORMATS, IMPORT_MODES, type CookieExportResult, type CookiePath, type ExportCookiesOptions, type ImportCookiesOptions } from "./cookie_files.ts";
import { AntidetectError, NotLaunched } from "./errors.ts";
import { AnswerBook, checkAnswerName, type FakeCall } from "./fake_answers.ts";
import { exportFile, parseCookieFile, report, withStatus } from "./fake_cookie_files.ts";
import { FakeSession } from "./fake_session.ts";
import { archivedProfileId, importAnswer } from "./fake_transfers.ts";
import type { DeviceSummary, OpenEphemeralOptions, ProfileOptions, ProfileSummary } from "./client.ts";
import { Proxy } from "./proxy.ts";
import { importForm, type ImportProfileOptions, type TransferPath } from "./transfers.ts";
import type { BackupJob, CookieImportMode, CookieImportReport, CookieInput, ImportPreview, RestoreReport } from "./types/results.ts";

export interface PendingImport {
  mode: CookieImportMode;
  cookies: CookieInput[];
}

export class FakeClient {
  readonly calls: FakeCall[] = [];
  readonly sessions: FakeSession[] = [];
  created: ProfileSummary[] = [];
  readonly pendingCookies = new Map<string, PendingImport>();
  readonly #answers = new AnswerBook();
  readonly #queued: FakeSession[];
  readonly #profileProxies = new Map<string, Proxy>();
  #ephemeralCount = 0;

  constructor(...sessions: FakeSession[]) {
    this.#queued = [...sessions];
  }

  /** Script the answer of a method, by its snake_case name. */
  answer(name: string, value: unknown): void {
    checkAnswerName(this, name, false);
    this.#answers.add(name, value);
  }

  async health(): Promise<Record<string, unknown>> {
    this.#record("health", {});
    return this.#take("health") as Record<string, unknown>;
  }

  async open(profileId: string): Promise<FakeSession> {
    this.#record("open", { profileId });
    this.#void("open");
    return this.#handOut(profileId, false);
  }

  async openEphemeral(options: OpenEphemeralOptions): Promise<FakeSession> {
    this.#record("open_ephemeral", { deviceId: options.deviceId, proxy: options.proxy, name: options.name });
    this.#void("open_ephemeral");
    this.#ephemeralCount += 1;
    const profileId = `ephemeral-${this.#ephemeralCount}`;
    this.#keepProxy(profileId, options.proxy);
    return this.#handOut(profileId, true);
  }

  /** The answer, or else profile-<n>. profiles() then lists it. */
  async createProfile(deviceId: string, options: ProfileOptions = {}): Promise<string> {
    this.#record("create_profile", { deviceId, proxy: options.proxy, name: options.name });
    const profileId = this.#answers.has("create_profile") ? String(this.#take("create_profile")) : `profile-${this.created.length + 1}`;
    this.#keepProxy(profileId, options.proxy);
    this.created.push({ id: profileId, name: options.name ?? null, deviceProfileId: deviceId, ephemeral: false, tileStatus: "idle" });
    return profileId;
  }

  /** Gone at once, as the daemon deletes with permanent=true: the fake has no trash. */
  async deleteProfile(profileId: string): Promise<void> {
    this.#record("delete_profile", { profileId });
    this.#void("delete_profile");
    this.created = this.created.filter((summary) => summary.id !== profileId);
  }

  async profiles(): Promise<ProfileSummary[]> {
    this.#record("profiles", {});
    if (this.#answers.has("profiles")) return this.#take("profiles") as ProfileSummary[];
    return this.created.map((summary) => ({ ...summary }));
  }

  /** The answer, or else no device: the fake has no catalog. */
  async devices(): Promise<DeviceSummary[]> {
    this.#record("devices", {});
    return this.#answers.has("devices") ? (this.#take("devices") as DeviceSummary[]) : [];
  }

  /**
   * The answer, or else the report of the file: state preview for dryRun, written into the open
   * session's jar, or pending for a stopped profile.
   */
  async importCookies(profileId: string, path: CookiePath, options: ImportCookiesOptions = {}): Promise<CookieImportReport> {
    const { format = "auto", mode = "merge", dryRun = false } = options;
    this.#record("import_cookies", { profileId, path, format, mode, dryRun });
    checkChoice("format", format, IMPORT_FORMATS);
    checkChoice("mode", mode, IMPORT_MODES);
    if (this.#answers.has("import_cookies")) return this.#take("import_cookies") as CookieImportReport;
    const [fileFormat, entries] = parseCookieFile(await readFile(path), format);
    const cookies = entries.flatMap((entry) => (entry.cookie === undefined ? [] : [entry.cookie]));
    const session = this.#running(profileId);
    if (dryRun || session === null) {
      if (!dryRun) this.pendingCookies.set(profileId, { mode, cookies });
      return report(dryRun ? "preview" : "pending", fileFormat, mode, withStatus(entries, "ready"));
    }
    session._cookieJar.write(mode, cookies);
    return report("written", fileFormat, mode, withStatus(entries, "written"));
  }

  /** The answer, or else the open session's jar written to path with mode 0600. A stopped profile throws NotLaunched. */
  async exportCookies(profileId: string, path: CookiePath, options: ExportCookiesOptions = {}): Promise<CookieExportResult> {
    const { format = "json", domains } = options;
    this.#record("export_cookies", { profileId, path, format, domains });
    checkChoice("format", format, EXPORT_FORMATS);
    if (this.#answers.has("export_cookies")) return this.#take("export_cookies") as CookieExportResult;
    const session = this.#running(profileId);
    if (session === null) throw new NotLaunched("not_launched", "start the profile to export its cookies", 409);
    return exportFile(session.cookies, path, path instanceof URL ? fileURLToPath(path) : path, format, domains);
  }

  /** The answer, or else the job of a backup() or an export() of a handed-out session. */
  async backupJob(jobId: string): Promise<BackupJob> {
    this.#record("backup_job", { jobId });
    if (this.#answers.has("backup_job")) return this.#take("backup_job") as BackupJob;
    const job = this.sessions.map((session) => session._backups.jobs.get(jobId)).find((found) => found !== undefined);
    if (job === undefined) throw new AntidetectError("not_found", `no transfer job ${jobId}`, 404);
    return { ...job };
  }

  /**
   * The answer, or else the import of a file of FakeSession.export: profiles() then lists the
   * profile, under a new id for onClash "copy". Another file throws NotAProfileFile, and a taken id
   * without onClash throws ProfileExists.
   */
  importProfile(path: TransferPath, options: ImportProfileOptions & { preview: true }): Promise<ImportPreview>;
  importProfile(path: TransferPath, options: ImportProfileOptions): Promise<RestoreReport>;
  async importProfile(path: TransferPath, options: ImportProfileOptions): Promise<ImportPreview | RestoreReport> {
    const { passphrase, recoveryKey, onClash, preview = false } = options;
    this.#record("import_profile", { path, passphrase, recoveryKey, onClash, preview });
    importForm(options);
    if (this.#answers.has("import_profile")) return this.#take("import_profile") as ImportPreview | RestoreReport;
    const profileId = archivedProfileId(await readFile(path));
    const known = new Set(this.created.map((summary) => summary.id));
    const taken = known.has(profileId) || this.sessions.some((session) => session.profileId === profileId);
    const keyKind = passphrase !== undefined ? "passphrase" : "backup";
    const answer = importAnswer({ profileId, keyKind, taken, onClash, preview, copyId: `${profileId}-copy-${this.created.length + 1}` });
    if ("restoredId" in answer && !known.has(answer.restoredId)) {
      this.created.push({ id: answer.restoredId, name: answer.restoredId, deviceProfileId: null, ephemeral: false, tileStatus: "idle" });
    }
    return answer;
  }

  async close(): Promise<void> {
    this.#record("close", {});
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  #record(name: string, args: Record<string, unknown>): void {
    this.calls.push([name, args]);
  }

  #take(name: string): unknown {
    return this.#answers.take(name, this.constructor.name);
  }

  #void(name: string): void {
    if (this.#answers.has(name)) this.#take(name);
  }

  #running(profileId: string): FakeSession | null {
    return this.sessions.filter((session) => session.profileId === profileId && !session.closed).at(-1) ?? null;
  }

  // Only a static proxy has a host and port for the session label.
  #keepProxy(profileId: string, proxy: ProfileOptions["proxy"]): void {
    if (proxy instanceof Proxy) this.#profileProxies.set(profileId, proxy);
  }

  #handOut(profileId: string, ephemeral: boolean): FakeSession {
    const session = this.#queued.shift() ?? new FakeSession();
    session.profileId = profileId;
    session.ephemeral = ephemeral;
    this.sessions.push(session);
    const proxy = this.#profileProxies.get(profileId);
    if (proxy !== undefined) session._proxyRules.profile = { label: `${proxy.type} ${proxy.host}:${proxy.port}`, exitIp: null, exitCountry: null };
    const pending = this.pendingCookies.get(profileId);
    if (pending !== undefined) {
      this.pendingCookies.delete(profileId);
      session._cookieJar.write(pending.mode, pending.cookies);
    }
    return session;
  }
}
