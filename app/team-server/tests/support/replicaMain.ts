// One test replica process: the env of spec 3.1, 127.0.0.1 on a free port,
// and one ready line on stdout for startReplicas.
import { loadServerConfig } from "../../src/config.ts";
import { buildTeamServer } from "../../src/app.ts";

const intervalText = process.env.TEAM_TEST_SCHEDULER_MS;
const server = await buildTeamServer(loadServerConfig(process.env), {
  schedulerIntervalMs: intervalText === undefined ? undefined : Number(intervalText),
});
const address = await server.app.listen({ host: "127.0.0.1", port: 0 });
process.stdout.write(`TEAM_REPLICA_READY ${new URL(address).port} ${server.replicaId}\n`);

process.once("SIGTERM", () => {
  server.close().then(
    () => process.exit(0),
    (error: unknown) => {
      process.stderr.write(`replica close failed: ${String(error)}\n`);
      process.exit(1);
    },
  );
});
