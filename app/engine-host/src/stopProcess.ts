// Stop a spawned process and wait for its exit. Chrome writes its profile while
// it shuts down, so a caller that deletes the user-data-dir must wait for the
// exit, or the recursive remove fails on files still being written.

import type { EngineProcessHandle } from "./processSpawner.ts";

// Resolves true when the process exits within ms, false otherwise.
export async function exitsWithin(process: EngineProcessHandle, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const exited = await Promise.race([process.exited.then(() => true), timedOut]);
  clearTimeout(timer);
  return exited;
}

// Send SIGTERM and wait for the exit; SIGKILL after graceMs.
export async function stopProcess(process: EngineProcessHandle, graceMs: number): Promise<void> {
  process.kill();
  if (!(await exitsWithin(process, graceMs))) {
    process.kill("SIGKILL");
    await process.exited;
  }
}
