// The proxy_scripts table (spec 2026-11-19-programmable-proxy D7, 2.9). Save runs
// parseScript, so a stored script always loads. meta_json keeps the parse result:
// the meta object and the hook flags, plainPac among them. A built-in script
// (exit gate D5) ships with the app, is seeded on start and is read-only.

import type { Db } from "@antidetect/profiles";
import { parseScript, ScriptError, type BuiltinScript, type ParsedScript, type ScriptMeta } from "@antidetect/proxy";
import { conflict, HttpError, notFound, unprocessable } from "./errors.ts";
import { newProxyScriptId } from "./ids.ts";

export interface ProxyScriptDto {
  id: string;
  name: string;
  source: string;
  meta: ScriptMeta | null;
  plainPac: boolean;
  builtin: boolean;
  // The built-in release of the script. null for a user script.
  version: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaveScriptInput {
  source: string;
  name?: string;
}

interface ScriptRow {
  id: string;
  name: string;
  source: string;
  meta_json: string;
  created_at: string;
  updated_at: string;
  builtin: number;
  version: number | null;
}

const UNTITLED = "Untitled script";
const READ_ONLY = "built-in scripts are read-only; duplicate it to change it";

const INSERT = `INSERT INTO proxy_scripts (id, name, source, meta_json, created_at, updated_at, builtin, version)
  VALUES (@id, @name, @source, @meta_json, @created_at, @updated_at, @builtin, @version)`;

// meta_json saved before the exit gate holds no meta.gate: it reads as no gate.
function toDto(row: ScriptRow): ProxyScriptDto {
  const parsed = JSON.parse(row.meta_json) as ParsedScript;
  return {
    id: row.id,
    name: row.name,
    source: row.source,
    meta: parsed.meta ? { ...parsed.meta, gate: parsed.meta.gate ?? null } : null,
    plainPac: parsed.plainPac,
    builtin: row.builtin === 1,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function userRow(name: string, source: string, metaJson: string): ScriptRow {
  const now = new Date().toISOString();
  return { id: newProxyScriptId(), name, source, meta_json: metaJson, created_at: now, updated_at: now, builtin: 0, version: null };
}

// A ScriptError is about the script text, so the client gets 422. Any other error
// goes up as it is.
async function parseOrRefuse(source: unknown): Promise<ParsedScript> {
  if (typeof source !== "string") throw unprocessable("source is not a string; send the script text as source");
  try {
    return await parseScript(source);
  } catch (error) {
    if (error instanceof ScriptError) throw unprocessable(error.message);
    throw error;
  }
}

function readName(name: unknown, parsed: ParsedScript): string {
  if (name === undefined || name === null || name === "") return parsed.meta?.name ?? UNTITLED;
  if (typeof name !== "string") throw unprocessable("name is not a string; send a text name or leave it out");
  return name;
}

export class ProxyScriptStore {
  constructor(private readonly db: Db) {}

  private row(id: string): ScriptRow | null {
    const row = this.db.prepare("SELECT * FROM proxy_scripts WHERE id = ?").get(id) as ScriptRow | undefined;
    return row ?? null;
  }

  list(): ProxyScriptDto[] {
    const rows = this.db.prepare("SELECT * FROM proxy_scripts ORDER BY created_at, id").all() as ScriptRow[];
    return rows.map(toDto);
  }

  get(id: string): ProxyScriptDto {
    const row = this.row(id);
    if (!row) throw notFound(`no proxy script ${id}`);
    return toDto(row);
  }

  exists(id: string): boolean {
    return this.row(id) !== null;
  }

  async create(input: SaveScriptInput): Promise<ProxyScriptDto> {
    const parsed = await parseOrRefuse(input.source);
    const row = userRow(readName(input.name, parsed), input.source, JSON.stringify(parsed));
    this.db.prepare(INSERT).run(row);
    return toDto(row);
  }

  // A new user script with the source of any script, built-in or not.
  duplicate(id: string): ProxyScriptDto {
    const original = this.row(id);
    if (!original) throw notFound(`no proxy script ${id}`);
    const row = userRow(`${original.name} (copy)`, original.source, original.meta_json);
    this.db.prepare(INSERT).run(row);
    return toDto(row);
  }

  // Insert a missing built-in and update one stored at a lower version. The
  // conflict clause makes the write one row when two replicas start together.
  async seedBuiltins(scripts: readonly BuiltinScript[]): Promise<void> {
    const upsert = this.db.prepare(
      `${INSERT}
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, source = excluded.source, meta_json = excluded.meta_json,
         updated_at = excluded.updated_at, version = excluded.version
       WHERE proxy_scripts.builtin = 1 AND (proxy_scripts.version IS NULL OR proxy_scripts.version < excluded.version)`,
    );
    for (const script of scripts) {
      const parsed = await parseScript(script.source);
      const now = new Date().toISOString();
      upsert.run({
        id: script.id,
        name: script.name,
        source: script.source,
        meta_json: JSON.stringify(parsed),
        created_at: now,
        updated_at: now,
        builtin: 1,
        version: script.version,
      });
    }
  }

  async update(id: string, input: SaveScriptInput): Promise<ProxyScriptDto> {
    const existing = this.row(id);
    if (!existing) throw notFound(`no proxy script ${id}`);
    if (existing.builtin === 1) throw conflict(READ_ONLY);
    const parsed = await parseOrRefuse(input.source);
    const row: ScriptRow = {
      ...existing,
      name: readName(input.name, parsed),
      source: input.source,
      meta_json: JSON.stringify(parsed),
      updated_at: new Date().toISOString(),
    };
    this.db
      .prepare("UPDATE proxy_scripts SET name = @name, source = @source, meta_json = @meta_json, updated_at = @updated_at WHERE id = @id")
      .run(row);
    return toDto(row);
  }

  remove(id: string): void {
    const existing = this.row(id);
    if (!existing) throw notFound(`no proxy script ${id}`);
    if (existing.builtin === 1) throw conflict(READ_ONLY);
    const user = this.db
      .prepare("SELECT id FROM proxies WHERE source = 'script' AND json_extract(source_json, '$.scriptId') = ? LIMIT 1")
      .get(id) as { id: string } | undefined;
    if (user) {
      throw new HttpError(409, `proxy script ${id} is in use by proxy ${user.id}; set another proxy source on that profile first`);
    }
    this.db.prepare("DELETE FROM proxy_scripts WHERE id = ?").run(id);
  }

  // Every secret name that a stored script declares in meta.secrets, with the
  // names of the scripts that declare it.
  declaredSecrets(): Map<string, string[]> {
    const users = new Map<string, string[]>();
    for (const script of this.list()) {
      for (const name of new Set(script.meta?.secrets ?? [])) users.set(name, [...(users.get(name) ?? []), script.name]);
    }
    return users;
  }
}
