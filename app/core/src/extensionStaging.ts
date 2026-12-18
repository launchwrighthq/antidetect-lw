// The staging area of a library add or update (profile-extensions spec 2.4, 2.6, R6). Each stage
// is `<root>/<stageId>/` with its metadata in `stage.json`, so any core process on the data dir
// reads it. A stage older than the TTL counts as gone, and sweep() removes it.

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const STAGE_TTL_MS = 3_600_000;
const STAGE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type StageMeta = Record<string, unknown>;

export interface StageHandle {
  stageId: string;
  dir: string;
  // Where the unpacked extension goes inside the stage.
  packageDir: string;
}

export interface StageRecord extends StageHandle {
  createdAt: number;
  meta: StageMeta;
}

export interface StagingArea {
  readonly root: string;
  create(): Promise<StageHandle>;
  read(stageId: string): Promise<StageRecord | null>;
  writeMeta(stageId: string, meta: StageMeta): Promise<void>;
  remove(stageId: string): Promise<void>;
  sweep(): Promise<string[]>;
}

export interface StagingAreaOptions {
  root: string;
  now?: () => number;
  ttlMs?: number;
}

interface StageFile {
  stageId: string;
  createdAt: number;
  meta: StageMeta;
}

export function createStagingArea(options: StagingAreaOptions): StagingArea {
  const { root } = options;
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? STAGE_TTL_MS;

  const handle = (stageId: string): StageHandle => {
    const dir = join(root, stageId);
    return { stageId, dir, packageDir: join(dir, "package") };
  };

  const readFileOf = async (stageId: string): Promise<StageFile | null> => {
    try {
      return JSON.parse(await readFile(join(root, stageId, "stage.json"), "utf8")) as StageFile;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return null;
      throw error;
    }
  };

  const writeFileOf = async (file: StageFile): Promise<void> => {
    const path = join(root, file.stageId, "stage.json");
    await writeFile(`${path}.tmp`, JSON.stringify(file));
    await rename(`${path}.tmp`, path);
  };

  const remove = async (stageId: string): Promise<void> => {
    if (!STAGE_ID_PATTERN.test(stageId)) return;
    await rm(join(root, stageId), { recursive: true, force: true });
  };

  // A folder with no readable stage.json, such as one left by a crash before the first write,
  // ages by its folder mtime. Null means another process removed the stage meanwhile.
  const createdAtOf = async (stageId: string): Promise<number | null> => {
    const file = await readFileOf(stageId);
    if (file) return file.createdAt;
    try {
      return (await stat(join(root, stageId))).mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  };

  return {
    root,

    async create() {
      const stage = handle(randomUUID());
      await mkdir(stage.dir, { recursive: true });
      await writeFileOf({ stageId: stage.stageId, createdAt: now(), meta: {} });
      return stage;
    },

    async read(stageId) {
      if (!STAGE_ID_PATTERN.test(stageId)) return null;
      const file = await readFileOf(stageId);
      if (!file) return null;
      if (now() - file.createdAt >= ttlMs) {
        await remove(stageId);
        return null;
      }
      return { ...handle(stageId), createdAt: file.createdAt, meta: file.meta };
    },

    async writeMeta(stageId, meta) {
      const file = STAGE_ID_PATTERN.test(stageId) ? await readFileOf(stageId) : null;
      if (!file) throw new Error(`No stage ${stageId} under ${root}`);
      await writeFileOf({ ...file, meta: { ...file.meta, ...meta } });
    },

    remove,

    async sweep() {
      let names: string[];
      try {
        names = await readdir(root);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      const removed: string[] = [];
      for (const name of names.filter((entry) => STAGE_ID_PATTERN.test(entry))) {
        const createdAt = await createdAtOf(name);
        if (createdAt === null || now() - createdAt < ttlMs) continue;
        await remove(name);
        removed.push(name);
      }
      return removed;
    },
  };
}
