import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The data/ folder of this package: devices/, releases/ and the lock file.
export const DEFAULT_DATA_DIR = fileURLToPath(new URL("../data", import.meta.url));

export function jsonFileNames(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
}

export function readJsonFile(dir: string, name: string, kind: string): unknown {
  try {
    return JSON.parse(readFileSync(join(dir, name), "utf8"));
  } catch (error) {
    throw new Error(`${kind} file ${name} cannot be read: ${(error as Error).message}`, { cause: error });
  }
}
