// The path check of agent-control spec 2.7 for set_input_files and drop_files.
// It runs before any engine call. The upload root and a count limit are v1.1
// work (A4), so a list has no count limit and a file has no size limit.

import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { ToolError } from "./toolResults.ts";

// Returns the real path of each file, in order. A wrong list throws
// invalid_paths before the disk is read; a missing path or a non-file throws
// not_a_file.
export async function checkUploadPaths(value: unknown): Promise<string[]> {
  const paths = requireAbsolutePaths(value);
  const real: string[] = [];
  for (const path of paths) real.push(await regularFile(path));
  return real;
}

function requireAbsolutePaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ToolError("invalid_paths", "paths must be a non-empty array of absolute file paths");
  }
  for (const path of value) {
    if (typeof path !== "string" || !isAbsolute(path)) {
      throw new ToolError("invalid_paths", `path ${JSON.stringify(path)} is not an absolute path`);
    }
  }
  return value as string[];
}

async function regularFile(path: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new ToolError("not_a_file", `path ${path} does not exist`);
    }
    throw new Error(`could not resolve path ${path}: ${(err as Error).message}`, { cause: err });
  }
  const info = await stat(real);
  if (!info.isFile()) throw new ToolError("not_a_file", `path ${path} is not a regular file`);
  return real;
}
