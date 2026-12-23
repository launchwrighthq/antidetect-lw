// The entry point: manages profiles and opens one as a Session (python-client spec 2.6, 2.7).

import { randomBytes } from "node:crypto";
import * as backups from "./backups.ts";
import * as cookieFiles from "./cookie_files.ts";
import { AntidetectError } from "./errors.ts";
import type { ProviderProxy, Proxy, ScriptProxy } from "./proxy.ts";
import { Session } from "./session.ts";
import * as transfers from "./transfers.ts";
import { Transport } from "./transport.ts";
import type { BackupJob, CookieImportReport, ImportPreview, RestoreReport } from "./types/results.ts";
import { isRecord } from "./values.ts";

const RUNNING_STATES = new Set(["running", "paused"]);

export interface ClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export interface ProfileOptions {
  proxy?: Proxy | ProviderProxy | ScriptProxy;
  name?: string;
}

export interface OpenEphemeralOptions extends ProfileOptions {
  deviceId: string;
}

/** One entry of GET /api/profiles. The daemon sends more fields than these. */
export interface ProfileSummary {
  id: string;
  tileStatus?: string;
  ephemeral?: boolean;
  [field: string]: unknown;
}

/** One entry of GET /api/devices. The daemon sends more fields than these. */
export interface DeviceSummary {
  id: string;
  os?: string;
  formFactor?: "desktop" | "mobile";
  chromeVersion?: string;
  complete?: boolean;
  [field: string]: unknown;
}

export class Client {
  readonly #transport: Transport;

  constructor(options: ClientOptions = {}) {
    const baseUrl = options.baseUrl ?? "http://127.0.0.1:4765";
    if (!URL.canParse(baseUrl)) throw new TypeError(`baseUrl ${JSON.stringify(baseUrl)} is not a URL`);
    this.#transport = new Transport(baseUrl, options.timeoutMs ?? 60000);
  }

  async health(): Promise<Record<string, unknown>> {
    return (await this.#transport.request("GET", "/api/health")) as Record<string, unknown>;
  }

  /** A Session on the profile. An idle profile launches first. */
  async open(profileId: string): Promise<Session> {
    const summary = await this.#summary(profileId);
    if (!RUNNING_STATES.has(String(summary.tileStatus))) await this.#transport.request("POST", `${profilePath(profileId)}/launch`);
    return withClientDefaults(new Session(this.#transport, profileId, Boolean(summary.ephemeral)));
  }

  /** Create an ephemeral profile and launch it. A failed launch deletes the profile. */
  async openEphemeral(options: OpenEphemeralOptions): Promise<Session> {
    const profileId = await this.#create(options.deviceId, options, true);
    try {
      await this.#transport.request("POST", `${profilePath(profileId)}/launch`);
    } catch (launchError) {
      if (!(launchError instanceof AntidetectError)) throw launchError;
      try {
        await this.#transport.request("DELETE", profilePath(profileId));
      } catch (deleteError) {
        if (!(deleteError instanceof AntidetectError)) throw deleteError;
        launchError.addNote(`the delete of profile ${profileId} failed: ${deleteError}`);
      }
      throw launchError;
    }
    return withClientDefaults(new Session(this.#transport, profileId, true));
  }

  /** Create a saved profile on a catalog device and return its id. The name defaults to client-<8 hex digits>. */
  createProfile(deviceId: string, options: ProfileOptions = {}): Promise<string> {
    return this.#create(deviceId, { ...options, name: options.name ?? `client-${randomBytes(4).toString("hex")}` }, false);
  }

  /** Delete the profile and its data at once, past the trash. The daemon stops it first when it runs. */
  async deleteProfile(profileId: string): Promise<void> {
    await this.#transport.request("DELETE", `${profilePath(profileId)}?permanent=true`);
  }

  async profiles(): Promise<ProfileSummary[]> {
    const profiles = await this.#transport.request("GET", "/api/profiles");
    if (!Array.isArray(profiles)) throw new AntidetectError("bad_response", `the profile list is ${JSON.stringify(profiles).slice(0, 200)}`);
    return profiles as ProfileSummary[];
  }

  /** The device summaries of GET /api/devices. The id of a row is the deviceId of openEphemeral and createProfile. */
  async devices(): Promise<DeviceSummary[]> {
    const devices = await this.#transport.request("GET", "/api/devices");
    if (!Array.isArray(devices)) throw new AntidetectError("bad_response", `the device list is ${JSON.stringify(devices).slice(0, 200)}`);
    return devices as DeviceSummary[];
  }

  /**
   * Send a JSON or Netscape cookie file to the profile and return the report. A running profile
   * gets the cookies at once (state written), a stopped one at its next start (state pending).
   * dryRun checks the file and writes nothing (state preview).
   */
  importCookies(profileId: string, path: cookieFiles.CookiePath, options: cookieFiles.ImportCookiesOptions = {}): Promise<CookieImportReport> {
    return cookieFiles.importCookies(this.#transport, profilePath(profileId), path, options);
  }

  /** Write the running profile's cookies to path, mode 0600 on Linux and macOS. A stopped profile throws NotLaunched. */
  exportCookies(profileId: string, path: cookieFiles.CookiePath, options: cookieFiles.ExportCookiesOptions = {}): Promise<cookieFiles.CookieExportResult> {
    return cookieFiles.exportCookies(this.#transport, profilePath(profileId), path, options);
  }

  /** The job of a backup or an export, from Session.backup or Session.export with wait false: state running, done or failed. */
  backupJob(jobId: string): Promise<BackupJob> {
    return backups.readJob(this.#transport, jobId);
  }

  /**
   * Send a local .adprofile or .adbackup file to the core and import the profile. Pass the export
   * passphrase, or the recovery key for a backup of another install. preview answers the preview
   * and writes nothing. onClash is needed when a profile with the archived id exists.
   */
  importProfile(path: transfers.TransferPath, options: transfers.ImportProfileOptions & { preview: true }): Promise<ImportPreview>;
  importProfile(path: transfers.TransferPath, options: transfers.ImportProfileOptions): Promise<RestoreReport>;
  importProfile(path: transfers.TransferPath, options: transfers.ImportProfileOptions): Promise<ImportPreview | RestoreReport> {
    return transfers.importProfile(this.#transport, path, options);
  }

  /** fetch keeps no connection pool per client, so close holds nothing to release. */
  async close(): Promise<void> {}

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  async #create(deviceId: string, options: ProfileOptions, ephemeral: boolean): Promise<string> {
    const body: Record<string, unknown> = { deviceProfileId: deviceId };
    if (ephemeral) body.ephemeral = true;
    if (options.name !== undefined) body.name = options.name;
    if (options.proxy !== undefined) body.proxy = options.proxy.toJson();
    const created = await this.#transport.request("POST", "/api/profiles", body);
    if (!isRecord(created) || typeof created.id !== "string") {
      throw new AntidetectError("bad_response", `profile create returned ${JSON.stringify(created).slice(0, 200)}`);
    }
    return created.id;
  }

  async #summary(profileId: string): Promise<ProfileSummary> {
    const found = (await this.profiles()).find((summary) => isRecord(summary) && summary.id === profileId);
    if (found === undefined) throw new AntidetectError("not_found", `no profile ${profileId}`, 404);
    return found;
  }
}

/**
 * Pin the default tab (tabs spec D4) and dismiss dialogs (python-client spec 2.7). A failure
 * closes an ephemeral session, which deletes it; a saved profile stays as it is.
 */
async function withClientDefaults(session: Session): Promise<Session> {
  try {
    await session._pinTab();
    await session.setDialogPolicy({ action: "dismiss" });
  } catch (policyError) {
    if (!session.ephemeral || !(policyError instanceof AntidetectError)) throw policyError;
    try {
      await session.close();
    } catch (closeError) {
      if (!(closeError instanceof AntidetectError)) throw closeError;
      policyError.addNote(`the close of ${session.profileId} failed: ${closeError}`);
    }
    throw policyError;
  }
  return session;
}

function profilePath(profileId: string): string {
  return `/api/profiles/${encodeURIComponent(profileId)}`;
}
