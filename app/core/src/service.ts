// Assemble and run the core daemon (spec section 2.6). start opens the HTTP API
// the UI reaches and, when Settings enable it, the MCP server an agent connects
// to. A change of the Settings switch opens or closes the MCP listener of this
// process at once; another replica follows at its next start. stop closes the MCP server, stops every launched engine process, closes the
// HTTP server, and disposes the database handles. The MCP server is built from
// the focused-session controller before this, so start only toggles its listener.
// start first runs prepareCore: it deletes each ephemeral profile a dead run
// left (python-client D4), recovers the transfer jobs and staging folders of a
// stopped core, and starts the backup schedule (profile-backup-transfer 2.12 to 2.14).
// The transfer job recovery timer runs while the core runs, and stop ends the
// running transfer jobs of this process as interrupted (2.13).
// It then starts the hourly trash purge (organisation spec 2.8).
// In a team, start then closes the engines an earlier core left (team-sharing
// R211) before /api listens, and starts the team poll after the listen.
// The warm-up tick starts after the listen and stops before the sessions stop
// (profile-warmup spec 2.3), so no tick claims a session during shutdown.

import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import type { McpServer, McpServerHandle, McpServerOptions, McpListenAddress } from "@antidetect/mcp";
import { CoreApi, type CoreContext } from "./coreApi.ts";
import { buildHttpApi, type HttpTeamOptions } from "./httpApi.ts";
import { sweepEphemeralProfiles } from "./profileRemoval.ts";
import { startTrashPurge, type TrashPurgeHandle } from "./trashPurge.ts";
import { startJobRecovery, type JobRecoveryHandle } from "./transfer/jobRecovery.ts";
import type { BatchJobs } from "./batchRunner.ts";
import type { RestoreSetService } from "./restoreSetService.ts";
import type { ExtensionLibraryService } from "./extensionLibrary.ts";
import type { StoreCatalog } from "./storeCatalog/storeCatalog.ts";
import type { SessionManager } from "./sessionManager.ts";
import type { McpConfig } from "./config.ts";
import type { SolverService } from "./solvers/types.ts";

export interface HttpAddress {
  host: string;
  port: number;
}

export interface CoreAddresses {
  http: HttpAddress;
  mcp: McpListenAddress | null;
}

export interface CoreService {
  start(): Promise<CoreAddresses>;
  stop(): Promise<void>;
}

export interface CoreServiceDeps {
  context: CoreContext;
  mcpServer: McpServer;
  sessions: SessionManager;
  // Batch jobs (bulk-actions spec 2.3). A start marks open batches interrupted and resumes none.
  batches?: BatchJobs;
  // Stop all and the restore set (stop-all-restore spec 2.2). A start saves the
  // running rows that the last core left as the restore set (D4).
  restore?: RestoreSetService;
  dispose?: () => Promise<void> | void;
  team?: CoreServiceTeam;
  // The captcha solver service (captcha-solvers spec 2.12). Absent, the solver routes answer 501.
  solvers?: SolverService;
  // The store catalog (extensions-marketplace spec 2.3). Absent, the store routes answer 501.
  storeCatalog?: StoreCatalog;
}

export interface CoreServiceTeam {
  http: HttpTeamOptions;
  mcpAuthorize: NonNullable<McpServerOptions["authorize"]>;
  // The orphan reap; it runs before /api serves.
  beforeListen(): Promise<void>;
  afterListen(): void;
  beforeStop(): Promise<void> | void;
}

export interface CoreServiceOptions {
  host: string;
  port: number;
  mcp: McpConfig;
  uiDir?: string;
  engine: "real" | "fake";
  // Whether a usable engine resolves right now, for the health route
  // (server-no-gpu spec 2.6). Absent, readiness is engine === "real".
  engineReady?: () => boolean;
}

export async function prepareCore(context: CoreContext): Promise<void> {
  await sweepEphemeralProfiles(context);
  const { transfer } = context;
  if (!transfer) return;
  await transfer.jobs.recoverInterrupted();
  await transfer.restore.removeStaleStaging(context.settings.get().dataDir);
  context.settings.installId();
  transfer.scheduler.start();
}

export function createCoreService(deps: CoreServiceDeps, options: CoreServiceOptions): CoreService {
  let app: FastifyInstance | undefined;
  let mcpHandle: McpServerHandle | undefined;
  let trashPurge: TrashPurgeHandle | undefined;
  let jobRecovery: JobRecoveryHandle | undefined;
  let boundPort: number | undefined;

  // One apply at a time, so two quick PATCHes never bind the port twice. A
  // failed apply went to its own caller, so the next one runs after it anyway.
  let mcpApplied: Promise<void> = Promise.resolve();
  function applyMcp(): Promise<void> {
    mcpApplied = mcpApplied.then(matchMcpSwitch, matchMcpSwitch);
    return mcpApplied;
  }

  async function matchMcpSwitch(): Promise<void> {
    const enabled = deps.context.settings.get().mcpEnabled;
    if (mcpHandle?.enabled === enabled) return;
    await mcpHandle?.close();
    mcpHandle = await deps.mcpServer.start({
      enabled,
      host: options.mcp.host,
      port: options.mcp.port,
      ...(deps.team ? { authorize: deps.team.mcpAuthorize } : {}),
    });
  }

  return {
    async start(): Promise<CoreAddresses> {
      await prepareCore(deps.context);
      trashPurge = startTrashPurge(deps.context);
      if (deps.context.transfer) jobRecovery = startJobRecovery(deps.context.transfer.jobs);
      deps.batches?.store.interruptOpen(new Date().toISOString());
      deps.restore?.saveLeftover();
      if (deps.team) await deps.team.beforeListen();
      app = buildHttpApi(new CoreApi(deps.context), {
        uiDir: options.uiDir,
        engine: options.engine,
        ...(options.engineReady ? { engineReady: options.engineReady } : {}),
        batches: deps.batches,
        ...(deps.restore ? { restore: deps.restore } : {}),
        ...(deps.team ? { team: deps.team.http } : {}),
        ...(deps.solvers ? { solvers: deps.solvers } : {}),
        ...(deps.storeCatalog ? { storeCatalog: deps.storeCatalog } : {}),
        corePort: () => boundPort,
        bindHost: options.host,
      });
      await app.listen({ host: options.host, port: options.port });
      const bound = app.server.address() as AddressInfo;
      boundPort = bound.port;
      deps.context.warmup?.start();
      if (deps.context.extensions) startExtensionLibrary(deps.context.extensions);
      await applyMcp();
      deps.context.mcpEndpoint = { apply: applyMcp };
      deps.team?.afterListen();
      return {
        http: { host: options.host, port: bound.port },
        mcp: mcpHandle?.address ?? null,
      };
    },
    async stop(): Promise<void> {
      if (trashPurge) await trashPurge.stop();
      deps.batches?.runner.shutdown();
      if (mcpHandle) await mcpHandle.close();
      await deps.context.warmup?.stop();
      if (deps.team) await deps.team.beforeStop();
      await deps.sessions.stopAll();
      await deps.context.transfer?.cookieReads.stop();
      if (app) await app.close();
      if (jobRecovery) await jobRecovery.stop();
      await deps.context.transfer?.jobs.interruptOwn();
      if (deps.dispose) await deps.dispose();
    },
  };
}

// The stage sweep, the folder cleanup and the 24-hour update check run in the
// background after the listen (profile-extensions spec 2.9).
function startExtensionLibrary(extensions: ExtensionLibraryService): void {
  extensions.start().catch((error: unknown) => {
    process.stderr.write(`extension library start failed: ${error instanceof Error ? error.message : String(error)}\n`);
  });
}
