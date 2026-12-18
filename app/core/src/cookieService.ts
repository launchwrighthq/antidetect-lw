// The one cookie file service of every surface (cookie spec 2.5 to 2.9, D10).
// A running profile gets an import at once through the engine; a stopped one
// gets a pending import that the next launch applies. Export needs a running
// profile (D8). A log line holds counts and reasons only, never a value (D9).

import {
  assertCookieFileSize,
  CookieFileError,
  COOKIE_WRITE_BATCH,
  formatCookieFile,
  parseCookieFile,
  planCookieImport,
  writtenReport,
  type Cookie,
  type CookieExport,
  type CookieExportRequest,
  type CookieFileFormatOption,
  type CookieImportMode,
  type CookieImportPlan,
  type CookieImportReport,
  type CookieState,
  type SetCookieResult,
} from "@antidetect/contracts";
import { EngineCallError } from "@antidetect/engine-host";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import type { CookieImportStore } from "./cookieImportStore.ts";
import { HttpError } from "./errors.ts";
import type { ProxyStore } from "./proxyStore.ts";
import type { LaunchedSession, SessionManager } from "./sessionManager.ts";

export interface CookieImportInput {
  text: string;
  format: CookieFileFormatOption;
  mode: CookieImportMode;
  dryRun: boolean;
}

export interface CookieDownload {
  file: CookieExport;
  fileName: string;
}

export interface CookieServiceDeps {
  profiles: Pick<ProfileStore, "get">;
  sessions: Pick<SessionManager, "get" | "isLaunching">;
  store: CookieImportStore;
  proxyStore: Pick<ProxyStore, "record">;
  now?: () => Date;
}

const FILE_ERROR_STATUS: Record<CookieFileError["code"], number> = {
  invalid_cookie_file: 400,
  too_many_cookies: 422,
  cookie_file_too_large: 413,
};

function fileHttpError(error: unknown): unknown {
  if (!(error instanceof CookieFileError)) return error;
  const fields = error.position === undefined ? {} : { position: error.position };
  return new HttpError(FILE_ERROR_STATUS[error.code], error.message, { code: error.code, fields, cause: error });
}

// The engine answered results[i] for accepted[i]; the jar is not readable any
// more, so every ok result counts as written.
function assumedJar(accepted: CookieImportPlan["accepted"], results: SetCookieResult[]): Cookie[] {
  return results.flatMap((result, position) => {
    const cookie = accepted[position]?.cookie;
    if (!result.ok || cookie === undefined) return [];
    return [{ ...cookie, domain: cookie.domain ?? "", path: cookie.path ?? "/" } as Cookie];
  });
}

// Letters, digits, dot, dash and underscore survive; the rest becomes a dash.
export function exportFileName(profileName: string, format: CookieExportRequest["format"], now: Date): string {
  const base = profileName.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "").slice(0, 80) || "profile";
  return `${base}-cookies-${now.toISOString().slice(0, 10)}.${format === "json" ? "json" : "txt"}`;
}

function topDomains(jar: Cookie[]): { domain: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const cookie of jar) {
    const domain = cookie.domain.replace(/^\./, "");
    counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
    .slice(0, 10);
}

function logLine(text: string): void {
  process.stderr.write(`${text}\n`);
}

export class CookieService {
  private readonly now: () => Date;

  constructor(private readonly deps: CookieServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async importCookies(profileId: string, input: CookieImportInput): Promise<CookieImportReport> {
    const profile = await this.requireProfile(profileId);
    const plan = this.plan(profile, input);
    if (input.dryRun) return plan.report;
    if (this.deps.sessions.isLaunching?.(profileId) === true) {
      throw new HttpError(409, `profile ${profileId} is launching; import when it runs or after it stops`, { code: "launching" });
    }
    const session = this.deps.sessions.get(profileId);
    if (!session) return this.queue(profileId, plan);
    return this.writeLive(profileId, session, plan);
  }

  async exportCookies(profileId: string, request: CookieExportRequest): Promise<CookieExport> {
    return (await this.exportDownload(profileId, request)).file;
  }

  async exportDownload(profileId: string, request: CookieExportRequest): Promise<CookieDownload> {
    const profile = await this.requireProfile(profileId);
    const session = this.deps.sessions.get(profileId);
    if (!session) throw new HttpError(409, "start the profile to export its cookies", { code: "not_launched" });
    const file = formatCookieFile(await session.automation.getCookies(), request.format, request.domains);
    const { partitioned, unrepresentable } = file.leftOut;
    logLine(`cookie export of profile ${profileId}: ${file.count} cookies, ${partitioned} partitioned and ${unrepresentable} unrepresentable left out`);
    return { file, fileName: exportFileName(profile.name, request.format, this.now()) };
  }

  async state(profileId: string): Promise<CookieState> {
    await this.requireProfile(profileId);
    const pending = this.deps.store.pending(profileId);
    const lastImport = this.deps.store.lastApplied(profileId);
    const session = this.deps.sessions.get(profileId);
    if (!session) return { running: false, pending, lastImport };
    const jar = await session.automation.getCookies();
    return { running: true, count: jar.length, domains: topDomains(jar), pending, lastImport };
  }

  async cancelPending(profileId: string): Promise<void> {
    await this.requireProfile(profileId);
    if (await this.deps.store.cancel(profileId)) logLine(`cookie import of profile ${profileId}: the pending import was cancelled`);
  }

  private plan(profile: BrowserProfile, input: CookieImportInput): CookieImportPlan {
    try {
      assertCookieFileSize(Buffer.byteLength(input.text, "utf8"));
      return planCookieImport(parseCookieFile(input.text, input.format), {
        nowSeconds: Math.floor(this.now().getTime() / 1000),
        mode: input.mode,
        exitCountry: this.exitCountry(profile),
      });
    } catch (error) {
      throw fileHttpError(error);
    }
  }

  // The last proxy exit country, as the profile summary reads it.
  private exitCountry(profile: BrowserProfile): string | null {
    return profile.proxyId ? (this.deps.proxyStore.record(profile.proxyId)?.lastExitCountry ?? null) : null;
  }

  private async queue(profileId: string, plan: CookieImportPlan): Promise<CookieImportReport> {
    const report: CookieImportReport = { ...plan.report, state: "pending" };
    await this.deps.store.queue(profileId, report, plan.accepted.map(({ cookie }) => cookie));
    logLine(`cookie import of profile ${profileId} queued for the next launch: ${report.summary.ready} ready, ${report.summary.skipped} skipped`);
    return report;
  }

  private async writeLive(profileId: string, session: LaunchedSession, plan: CookieImportPlan): Promise<CookieImportReport> {
    const results: SetCookieResult[] = [];
    let jar: Cookie[];
    try {
      if (plan.report.mode === "replace") await session.automation.direct("clearCookies", {});
      for (let start = 0; start < plan.accepted.length; start += COOKIE_WRITE_BATCH) {
        const cookies = plan.accepted.slice(start, start + COOKIE_WRITE_BATCH).map(({ cookie }) => cookie);
        results.push(...(await session.automation.direct("setCookies", { cookies })).results);
      }
      jar = await session.automation.getCookies();
    } catch (error) {
      if (!this.stopped(profileId, session, error)) throw error;
      const partial = writtenReport(plan.report, plan.accepted, results, assumedJar(plan.accepted, results), "written");
      logLine(`cookie import of profile ${profileId} stopped with the profile: ${partial.summary.written} written of ${plan.accepted.length}`);
      throw new HttpError(409, `profile ${profileId} stopped during the cookie import; nothing is queued`, {
        code: "not_launched",
        fields: { report: partial },
        cause: error,
      });
    }
    const report = writtenReport(plan.report, plan.accepted, results, jar, "written");
    this.deps.store.recordLive(profileId, report);
    const { written, refused, skipped, evicted } = report.summary;
    logLine(`cookie import of profile ${profileId}: ${written} written, ${refused} refused, ${skipped} skipped, ${evicted} evicted`);
    return report;
  }

  private stopped(profileId: string, session: LaunchedSession, error: unknown): boolean {
    if (this.deps.sessions.get(profileId) !== session) return true;
    return error instanceof EngineCallError && error.code === "not_launched";
  }

  private async requireProfile(profileId: string): Promise<BrowserProfile> {
    const profile = await this.deps.profiles.get(profileId);
    if (!profile) throw new HttpError(404, `no profile ${profileId}`, { code: "no_such_profile" });
    return profile;
  }
}
