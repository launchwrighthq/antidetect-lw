// The startup of a helper process of a hidden display: wait for the socket it
// creates, and read its log when it fails.

import { readFile } from "node:fs/promises";
import type { EngineExit } from "./processSpawner.ts";

export type StartupOutcome = "ready" | "exited" | "timeout";

// A process that exits first is a failure, even when its socket file remains.
export async function waitForPath(
  path: string,
  timeoutMs: number,
  exited: Promise<EngineExit>,
  exists: (path: string) => boolean,
  pollMs = 50,
): Promise<StartupOutcome> {
  let gone = false;
  void exited.then(() => {
    gone = true;
  });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await Promise.resolve();
    if (gone) return "exited";
    if (exists(path)) return "ready";
    if (Date.now() >= deadline) return "timeout";
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export async function lastLogLines(path: string, count = 20): Promise<string> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "(no log written)";
    throw new Error(`cannot read ${path}: ${(error as Error).message}`, { cause: error });
  }
  const lines = text.trimEnd().split("\n");
  return text.trim() === "" ? "(the log is empty)" : lines.slice(-count).join("\n");
}
