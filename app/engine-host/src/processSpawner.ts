// Spawn the engine process. The port is injected, so a test can drive the host
// with a process double. The default runs the engine as a child process in its
// own group, so one kill stops the engine and any runner it spawned.

import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import type { EngineCommand } from "./engineCommand.ts";

export interface EngineExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}

export interface EngineProcessHandle {
  pid: number;
  // SIGTERM by default; SIGKILL when a stop outlasts its grace period.
  kill(signal?: NodeJS.Signals): void;
  // Resolves when the process fails to start or exits.
  readonly exited: Promise<EngineExit>;
  // The DevTools pipe of a command with cdpPipe: the engine reads fd 3
  // (toEngine) and writes fd 4 (fromEngine).
  readonly cdpStreams?: CdpStreams;
}

export interface CdpStreams {
  toEngine: NodeJS.WritableStream;
  fromEngine: NodeJS.ReadableStream;
}

export interface ProcessSpawner {
  spawn(command: EngineCommand): EngineProcessHandle;
}

export function childProcessSpawner(): ProcessSpawner {
  return {
    spawn(command: EngineCommand): EngineProcessHandle {
      const detached = process.platform !== "win32";
      const log = command.logPath === undefined ? null : openSync(command.logPath, "a");
      const stdio = commandStdio(command, log);
      const env = commandEnv(command);
      let child: ChildProcess;
      try {
        child = spawn(command.file, command.args, { stdio, detached, ...(env ? { env } : {}) });
      } finally {
        if (log !== null) closeSync(log);
      }
      const exited = new Promise<EngineExit>((resolve) => {
        child.once("error", (error: Error) => resolve({ code: null, signal: null, error }));
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });
      const pid = child.pid ?? -1;
      return {
        pid,
        exited,
        ...(command.cdpPipe ? { cdpStreams: childCdpStreams(child) } : {}),
        kill(signal: NodeJS.Signals = "SIGTERM"): void {
          if (detached && pid > 0) {
            try {
              process.kill(-pid, signal);
              return;
            } catch {
              // The group is already gone; fall back to the child handle.
            }
          }
          child.kill(signal);
        },
      };
    },
  };
}

// The stdio of a command: stdout and stderr to the log file, then fds 3 and 4
// as the DevTools pipe when the command asks for it.
export function commandStdio(command: EngineCommand, log: number | null): StdioOptions {
  const output: StdioOptions = log === null ? ["ignore", "ignore", "inherit"] : ["ignore", log, log];
  return command.cdpPipe ? [...output, "pipe", "pipe"] : output;
}

function childCdpStreams(child: ChildProcess): CdpStreams {
  const toEngine = child.stdio[3];
  const fromEngine = child.stdio[4];
  if (!toEngine || !fromEngine) throw new Error(`engine ${child.pid} got no DevTools pipe on fds 3 and 4`);
  return { toEngine: toEngine as NodeJS.WritableStream, fromEngine: fromEngine as NodeJS.ReadableStream };
}

// The child environment, or undefined to inherit the host's unchanged.
export function commandEnv(
  command: EngineCommand,
  inherited: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv | undefined {
  if (!command.env && !command.unsetEnv) return undefined;
  const env: NodeJS.ProcessEnv = { ...inherited };
  for (const name of command.unsetEnv ?? []) delete env[name];
  return { ...env, ...command.env };
}
