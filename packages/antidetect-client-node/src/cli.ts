#!/usr/bin/env node
// The antidetect-lw command: `antidetect-lw install` fills the cache and prints the paths.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AntidetectError } from "./errors.ts";
import { install } from "./installer.ts";

const USAGE = "usage: antidetect-lw install [--cache <dir>] [--target <target>] [--engine-version <v>] [--fonts-commit <c>] [--core-version <v>]";

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        cache: { type: "string" },
        target: { type: "string" },
        "engine-version": { type: "string" },
        "fonts-commit": { type: "string" },
        "core-version": { type: "string" },
      },
    });
  } catch (error) {
    process.stderr.write(`antidetect-lw: ${(error as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (parsed.positionals.length !== 1 || parsed.positionals[0] !== "install") {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const { values } = parsed;
  try {
    const installed = await install({
      cacheDir: values.cache,
      target: values.target,
      engineVersion: values["engine-version"],
      fontsCommit: values["fonts-commit"],
      coreVersion: values["core-version"],
    });
    process.stdout.write(`engine: ${installed.engine}\nfonts: ${installed.fonts}\ncore: ${installed.core}\ndownloaded: ${installed.downloaded.length} files\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof AntidetectError)) throw error;
    process.stderr.write(`antidetect-lw install: ${error.code}: ${error.message}\n`);
    return 1;
  }
}

// npm links the bin through a symlink, so the real paths decide whether this file is the program.
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
