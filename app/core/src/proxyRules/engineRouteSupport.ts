// Tells whether an engine binary can route proxy rules (tab-and-domain-proxy D14), with no
// engine start. An engine ignores a switch it does not know, so the launch itself cannot tell.
// A build with the route table holds the switch name as text in its code: the switch, the
// table and the methods land as one engine change. engine.json does not say it, and an engine
// folder that a developer points at has no engine.json.
// The answer is a process-local cache of the binary, which any replica rebuilds in seconds.

import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PROXY_ROUTES_SWITCH } from "@antidetect/contracts";
import type { InstalledEngine } from "../engineStore.ts";

export type EngineRouteSupport = (engine: Pick<InstalledEngine, "path" | "version">) => Promise<boolean>;

// The test switch of the fake engine that acts as a build before the route methods.
export const FAKE_ENGINE_NO_ROUTES = "--fake-engine-no-proxy-routes";

const MARKER = Buffer.from(PROXY_ROUTES_SWITCH.replace(/^--/, ""), "latin1");
const READ_CHUNK_BYTES = 8 * 1024 * 1024;
// Windows keeps the browser code in chrome.dll, macOS in "<Name> Framework", and a component
// build in many libraries beside the binary.
const CODE_FILE = /\.(dll|so|dylib)$| Framework$/;
const FRAMEWORK_DEPTH = 4;

async function holdsMarker(path: string): Promise<boolean> {
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(path, { highWaterMark: READ_CHUNK_BYTES }) as AsyncIterable<Buffer>) {
    const seam = Buffer.concat([tail, chunk.subarray(0, MARKER.length)]);
    if (seam.includes(MARKER) || chunk.includes(MARKER)) return true;
    tail = Buffer.from(chunk.subarray(-MARKER.length));
  }
  return false;
}

// The code files in dir, and in the folders below it down to depth. A missing dir gives none.
async function codeFiles(dir: string, depth: number): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const files = entries.filter((entry) => entry.isFile() && CODE_FILE.test(entry.name)).map((entry) => join(dir, entry.name));
  if (depth === 0) return files;
  for (const entry of entries) if (entry.isDirectory()) files.push(...(await codeFiles(join(dir, entry.name), depth - 1)));
  return files;
}

async function binaryRoutes(path: string): Promise<boolean> {
  if (await holdsMarker(path)) return true;
  const folder = dirname(path);
  const libraries = [...(await codeFiles(folder, 0)), ...(await codeFiles(join(folder, "..", "Frameworks"), FRAMEWORK_DEPTH))];
  for (const library of libraries) if (await holdsMarker(library)) return true;
  return false;
}

export function createEngineRouteSupport(engineArgs: readonly string[] = []): EngineRouteSupport {
  const known = new Map<string, Promise<boolean>>();
  return async (engine) => {
    if (engine.path === null) return !engineArgs.includes(FAKE_ENGINE_NO_ROUTES);
    const info = await stat(engine.path);
    const key = `${engine.path}|${info.mtimeMs}|${info.size}`;
    let answer = known.get(key);
    if (!answer) {
      answer = binaryRoutes(engine.path);
      known.set(key, answer);
      // A read error is no answer, so the next launch reads again.
      answer.catch(() => known.delete(key));
    }
    return answer;
  };
}
