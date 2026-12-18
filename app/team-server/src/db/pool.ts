// The PostgreSQL pool of one replica. query answers the rows; tx runs a
// function in one transaction on one connection; session holds one connection
// with no transaction, for session-level advisory locks.
import pg from "pg";

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  session<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function wrap(client: pg.Pool | pg.PoolClient): Queryable {
  return {
    async query<T>(sql: string, params: readonly unknown[] = []) {
      const result = await client.query(sql, params as unknown[]);
      return result.rows as T[];
    },
  };
}

export function openDb(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on("error", (error) => {
    // An idle client lost its connection; the pool drops it and opens another.
    process.emitWarning(`team server: idle database client failed: ${error.message}`);
  });
  const root = wrap(pool);

  async function withClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }

  return {
    query: root.query,
    tx: (fn) =>
      withClient(async (client) => {
        await client.query("BEGIN");
        try {
          const value = await fn(wrap(client));
          await client.query("COMMIT");
          return value;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      }),
    session: (fn) => withClient((client) => fn(wrap(client))),
    close: () => pool.end(),
  };
}
