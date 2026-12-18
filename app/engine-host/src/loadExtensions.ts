// Loads extensions into a running engine over the IPC socket
// (extensions-marketplace spec 2.7). An engine build before the method answers
// unknown_method, and the caller then keeps the load for the next launch.

import { UNKNOWN_METHOD_CODE, type LoadExtensionsResult } from "@antidetect/contracts";
import { EngineCallError } from "./errors.ts";
import type { EngineClient } from "./ipcClient.ts";

export const LOAD_EXTENSIONS_TIMEOUT_MS = 30_000;

export interface LoadExtensionsOptions {
  timeoutMs?: number;
}

// folders are absolute version folders. A call with no answer in time rejects
// with EngineCallError code timeout; the engine can still finish the load.
export async function loadExtensions(
  client: EngineClient,
  folders: readonly string[],
  options: LoadExtensionsOptions = {},
): Promise<LoadExtensionsResult> {
  const timeoutMs = options.timeoutMs ?? LOAD_EXTENSIONS_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new EngineCallError("timeout", `loadExtensions got no answer from the engine in ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([client.call("loadExtensions", { folders: [...folders] }), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function isUnknownMethod(error: unknown): boolean {
  return error instanceof EngineCallError && error.code === UNKNOWN_METHOD_CODE;
}
