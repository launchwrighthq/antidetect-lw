// Which hidden form a launch takes, and why a host has none (agent-display
// spec 2.8). In place needs a desktop session and an engine with the live
// move. Else the private screen of hidden-display spec 2.2 runs. The fake
// engine opens no window, so its hidden launch is in place on every host.

import { stat } from "node:fs/promises";
import type { InstalledEngine } from "./engineStore.ts";

export type HiddenForm = "in_place" | "private_screen";

export interface HiddenDisplays {
  formFor(engine: InstalledEngine): Promise<HiddenForm>;
  // Why a hidden launch of the engine cannot run, or null. A null engine reads
  // as one without the live move.
  gapFor(engine: InstalledEngine | null): Promise<string | null>;
  // Why no window of this host can reach a desktop, or null.
  desktopGap(): string | null;
}

export interface HiddenDisplayFacts {
  // False when every engine is the fake.
  realEngine: boolean;
  desktopSessionGap(): string | null;
  // The gap of the private compositor (hidden-display spec 2.7), or null.
  privateScreenGap(): string | null;
  hasLiveMove(binary: string): Promise<boolean>;
}

export function createHiddenDisplays(facts: HiddenDisplayFacts): HiddenDisplays {
  const liveMove = liveMoveCache(facts.hasLiveMove);

  async function inPlace(engine: InstalledEngine | null): Promise<boolean> {
    if (engine && engine.path === null) return true;
    if (facts.desktopSessionGap() !== null || !engine?.path) return false;
    return liveMove(engine.path);
  }

  return {
    formFor: async (engine) => ((await inPlace(engine)) ? "in_place" : "private_screen"),
    async gapFor(engine) {
      if (!facts.realEngine || (await inPlace(engine))) return null;
      const gap = facts.privateScreenGap();
      if (gap === null || facts.desktopSessionGap() !== null) return gap;
      return `${gap}; an engine with the live move hides windows with none of this, so update the engine`;
    },
    desktopGap: () => (facts.realEngine ? facts.desktopSessionGap() : null),
  };
}

// One scan per binary file, keyed by its path, mtime and size, so a republished
// engine in the same folder is read again.
function liveMoveCache(hasLiveMove: (binary: string) => Promise<boolean>): (binary: string) => Promise<boolean> {
  const results = new Map<string, Promise<boolean>>();
  return async (binary) => {
    const info = await stat(binary).catch((error: NodeJS.ErrnoException) => {
      // A build that replaces the engine file can take it away for a moment.
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) return false;
    const key = `${binary}|${info.mtimeMs}|${info.size}`;
    let result = results.get(key);
    if (!result) {
      result = hasLiveMove(binary);
      results.set(key, result);
      result.catch(() => results.delete(key));
    }
    return result;
  };
}
