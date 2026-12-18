// The container entry: read the env, migrate, serve on 0.0.0.0:8080.
import { loadServerConfig } from "./config.ts";
import { buildTeamServer } from "./app.ts";

export const SERVER_PORT = 8080;

const server = await buildTeamServer(loadServerConfig(process.env), { logger: true });
await server.ctx.store.ensureBucket();
await server.app.listen({ host: "0.0.0.0", port: SERVER_PORT });

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    server.close().then(
      () => process.exit(0),
      (error: unknown) => {
        server.app.log.error({ err: error }, "team server shutdown failed");
        process.exit(1);
      },
    );
  });
}
