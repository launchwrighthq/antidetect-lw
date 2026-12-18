// Provider API keys in the secret store under solver-key/<provider id>
// (captcha-solvers spec 2.9, D8). The store reports only whether a key is set;
// get serves the provider adapter, which reads the key for each task.

import { PROVIDER_IDS, solverKeyName, type ProviderId } from "@antidetect/contracts";
import type { KeychainStore } from "@antidetect/proxy";
import { notFound, unprocessable } from "../errors.ts";
import type { SolverKeyState } from "./types.ts";

export const MAX_SOLVER_KEY_LENGTH = 1024;

export function isProviderId(value: unknown): value is ProviderId {
  return (PROVIDER_IDS as readonly unknown[]).includes(value);
}

function checkProvider(id: unknown): ProviderId {
  if (!isProviderId(id)) throw notFound(`no captcha provider ${JSON.stringify(id)}; use one of ${PROVIDER_IDS.join(", ")}`);
  return id;
}

export class SolverKeys {
  constructor(private readonly keychain: KeychainStore) {}

  async list(): Promise<SolverKeyState[]> {
    const rows: SolverKeyState[] = [];
    for (const id of PROVIDER_IDS) {
      const value = await this.keychain.get(solverKeyName(id));
      rows.push({ id, set: value !== null && value.length > 0 });
    }
    return rows;
  }

  // null when no key is set.
  async get(id: ProviderId): Promise<string | null> {
    const value = await this.keychain.get(solverKeyName(checkProvider(id)));
    return value !== null && value.length > 0 ? value : null;
  }

  async set(id: ProviderId, value: unknown): Promise<void> {
    checkProvider(id);
    if (typeof value !== "string" || value.trim().length === 0 || value.length > MAX_SOLVER_KEY_LENGTH) {
      throw unprocessable(`the ${id} key is empty, too long or not a string; send { "value": "<key>" } of at most ${MAX_SOLVER_KEY_LENGTH} characters`, {
        code: "invalid_solver_key",
      });
    }
    await this.keychain.set(solverKeyName(id), value.trim());
  }

  async remove(id: ProviderId): Promise<void> {
    await this.keychain.remove(solverKeyName(checkProvider(id)));
  }
}
