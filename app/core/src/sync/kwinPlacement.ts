// Runs KWin scripts over the session D-Bus: the window placement of a sync (window-synchronizer
// spec 2.10, D12). The script goes to a temp file, loads with org.kde.kwin.Scripting.loadScript,
// runs, and unloads itself. A D-Bus failure or a script that does not finish throws with context,
// and the caller falls back (spec 3.5). KWin gives no match count: place returns the number of
// entries the finished script handled. One run at a time: a load unloads a script of the same name.

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KWIN_SCRIPT_NAME, kwinScript, type KwinPlacement, type KwinScript } from "./kwinScript.ts";

export interface KwinPlacer {
  place(entries: KwinPlacement[]): Promise<number>;
}

export interface KwinRunner {
  run(script: KwinScript): Promise<void>;
}

export type CommandRunner = (cmd: string, args: string[]) => Promise<string>;

export interface KwinPlacerOptions {
  run?: CommandRunner;
  env?: NodeJS.ProcessEnv;
  tmpDir?: string;
}

const KWIN_SERVICE = "org.kde.KWin";
const SCRIPTING_PATH = "/Scripting";
const SCRIPTING_INTERFACE = "org.kde.kwin.Scripting";
const GDBUS_TIMEOUT_MS = 5_000;
const FINISH_TIMEOUT_MS = 3_000;
const FINISH_POLL_MS = 100;

function gdbusRunner(env: NodeJS.ProcessEnv): CommandRunner {
  return (cmd, args) =>
    new Promise((resolve, reject) => {
      execFile(cmd, args, { env, timeout: GDBUS_TIMEOUT_MS }, (error, stdout, stderr) => {
        if (error) {
          const method = args[args.indexOf("--method") + 1];
          reject(new Error(`${cmd} ${method} failed: ${stderr.trim() || error.message}`, { cause: error }));
          return;
        }
        resolve(stdout);
      });
    });
}

function gdbusCall(objectPath: string, method: string, args: string[] = []): string[] {
  return ["call", "--session", "--dest", KWIN_SERVICE, "--object-path", objectPath, "--method", method, ...args];
}

// gdbus prints a reply tuple in GVariant text form, such as "(3,)", "(int32 3,)" or "(true,)".
function replyValue(output: string, method: string): string {
  const value = /^\((?:int32 )?([^,]+),\)$/.exec(output.trim())?.[1];
  if (value === undefined) throw new Error(`kwin script: ${method} gave an unexpected reply ${JSON.stringify(output.trim())}`);
  return value;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createKwinRunner(options: KwinPlacerOptions = {}): KwinRunner {
  const run = options.run ?? gdbusRunner(options.env ?? process.env);
  const scripting = (method: string, args: string[] = []) =>
    run("gdbus", gdbusCall(SCRIPTING_PATH, `${SCRIPTING_INTERFACE}.${method}`, args));

  async function isLoaded(name: string): Promise<boolean> {
    return replyValue(await scripting("isScriptLoaded", [name]), "isScriptLoaded") === "true";
  }

  async function waitForFinish(name: string): Promise<void> {
    const deadline = Date.now() + FINISH_TIMEOUT_MS;
    while (await isLoaded(name)) {
      if (Date.now() >= deadline) throw new Error(`kwin script ${name}: the script did not finish in ${FINISH_TIMEOUT_MS} ms`);
      await sleep(FINISH_POLL_MS);
    }
  }

  async function loadAndRun(path: string, name: string): Promise<void> {
    // A script left by an earlier run that did not finish blocks a load under the same name.
    await scripting("unloadScript", [name]);
    const id = Number(replyValue(await scripting("loadScript", [path, name]), "loadScript"));
    if (!Number.isInteger(id) || id < 0) throw new Error(`kwin script ${name}: loadScript refused the script (id ${id})`);
    try {
      await run("gdbus", gdbusCall(`${SCRIPTING_PATH}/Script${id}`, "org.kde.kwin.Script.run"));
      await waitForFinish(name);
    } catch (error) {
      await scripting("unloadScript", [name]).catch((unloadError: unknown) => {
        throw new Error(`kwin script ${name}: unloadScript failed after an error (${String(unloadError)})`, { cause: error });
      });
      throw error;
    }
  }

  async function writeScript(script: KwinScript): Promise<{ folder: string; path: string }> {
    const folder = await mkdtemp(join(options.tmpDir ?? tmpdir(), "antidetect-kwin-"));
    const path = join(folder, `${script.name}.js`);
    await writeFile(path, script.source, { mode: 0o600 });
    return { folder, path };
  }

  async function runOne(script: KwinScript): Promise<void> {
    const { folder, path } = await writeScript(script);
    try {
      await loadAndRun(path, script.name);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  function queued(work: () => Promise<void>): Promise<void> {
    const next = queue.then(work);
    // The queue only orders the runs; the caller gets the error of its own run.
    queue = next.catch(() => undefined);
    return next;
  }
  return {
    run: (script) => queued(() => runOne(script)),
  };
}

export function kwinPlacer(runner: KwinRunner): KwinPlacer {
  return {
    async place(entries) {
      if (entries.length === 0) return 0;
      await runner.run({ name: KWIN_SCRIPT_NAME, source: kwinScript(entries) });
      return entries.length;
    },
  };
}

export function createKwinPlacer(options: KwinPlacerOptions = {}): KwinPlacer {
  return kwinPlacer(createKwinRunner(options));
}
