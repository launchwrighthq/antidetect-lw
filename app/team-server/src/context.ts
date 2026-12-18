// What every route, job and service of one replica receives. It holds no
// shared state: the database and the object store hold that (instance-agnostic).
import type { ServerConfig } from "./config.ts";
import type { Db } from "./db/pool.ts";
import type { ObjectStore } from "./storage/objectStore.ts";

export interface ServerContext {
  db: Db;
  store: ObjectStore;
  config: ServerConfig;
  replicaId: string;
  now(): Date;
}
