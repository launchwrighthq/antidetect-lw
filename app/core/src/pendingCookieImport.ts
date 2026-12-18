// The pending cookie import of a launch (cookie spec 2.5, steps 3 to 8). The
// session manager claims the row before the engine starts, passes the handoff
// file, and after the launch saves the report of LaunchResult.cookieImport. A
// launch that throws, or an engine that answers no cookieImport, puts the row
// back to pending. The handoff file is deleted in every case.

import { writtenReport, type CookieImportPlan } from "@antidetect/contracts";
import type { EngineProcess } from "@antidetect/engine-host";
import type { ClaimedCookieImport, CookieImportStore } from "./cookieImportStore.ts";
import { removeCookieHandoff, writeCookieHandoff } from "./cookieHandoff.ts";
import type { SocketHost } from "./socketFolder.ts";

export interface PreparedCookieImport {
  path: string;
  complete(engine: EngineProcess): Promise<void>;
  release(): void;
}

export interface PendingCookieImports {
  prepare(profileId: string): Promise<PreparedCookieImport | null>;
}

// The ready entries of the pending report answer the payload cookies in order.
export function acceptedOf(claim: ClaimedCookieImport): CookieImportPlan["accepted"] {
  const ready = claim.report.entries.filter((entry) => entry.status === "ready");
  if (ready.length !== claim.cookies.length) {
    throw new Error(`cookie import ${claim.id} has ${ready.length} ready entries for ${claim.cookies.length} cookies`);
  }
  return claim.cookies.map((cookie, position) => ({ index: ready[position]!.index, cookie }));
}

function logLine(text: string): void {
  process.stderr.write(`${text}\n`);
}

async function complete(store: CookieImportStore, claim: ClaimedCookieImport, engine: EngineProcess): Promise<void> {
  const results = engine.cookieImport;
  if (results === undefined) {
    store.release(claim.id);
    logLine(`cookie import ${claim.id} of profile ${claim.profileId}: the engine answered no cookieImport; it stays pending`);
    return;
  }
  try {
    const jar = (await engine.client.call("getCookies", {})).cookies;
    const report = writtenReport(claim.report, acceptedOf(claim), results, jar, "applied");
    await store.finish(claim, report);
    const { written, refused, evicted } = report.summary;
    logLine(`cookie import ${claim.id} of profile ${claim.profileId} applied at launch: ${written} written, ${refused} refused, ${evicted} evicted`);
  } catch (error) {
    // The engine wrote the cookies, so the payload must not apply twice.
    await store.fail(claim);
    const reason = error instanceof Error ? error.message : String(error);
    logLine(`cookie import ${claim.id} of profile ${claim.profileId} applied at launch with no report: ${reason}`);
  }
}

export function pendingCookieImports(store: CookieImportStore, socketHost?: SocketHost): PendingCookieImports {
  return {
    async prepare(profileId) {
      const claim = await store.claim(profileId);
      if (!claim) return null;
      let path: string;
      try {
        path = await writeCookieHandoff({ mode: claim.report.mode, cookies: claim.cookies }, socketHost);
      } catch (error) {
        store.release(claim.id);
        throw error;
      }
      return { path, complete: (engine) => complete(store, claim, engine), release: () => store.release(claim.id) };
    },
  };
}

export async function launchWithCookieImport(
  prepared: PreparedCookieImport | null,
  launch: (cookieImportPath: string | undefined) => Promise<EngineProcess>,
): Promise<EngineProcess> {
  if (!prepared) return launch(undefined);
  let engine: EngineProcess;
  try {
    engine = await launch(prepared.path);
  } catch (error) {
    prepared.release();
    throw error;
  } finally {
    await removeCookieHandoff(prepared.path);
  }
  await prepared.complete(engine);
  return engine;
}
