// The state and retention rules of the installed engines (engine-version-updates
// spec D15, 2.11). An engine stays while it is Latest, pinned, running, or the
// fallback: the newest point of the newest installed major below Latest. An
// engine from ANTIDETECT_ENGINE_PATH is never removable. Pure functions over the
// store listing, the pin counts and the running sessions.

import type { InstalledEngine } from "./engineStore.ts";
import { isBehindStable } from "./engineStaleness.ts";

export type EngineState = "latest" | "pinned" | "fallback" | "replaced" | "removable" | "broken" | "no-device-data";
export type RetentionRule = "env" | "latest" | "pinned" | "running" | "fallback";

export interface EngineFacts {
  engines: readonly InstalledEngine[];
  // The engine a Latest profile launches on (EngineStore.latest()).
  latest: InstalledEngine | null;
  pinnedMajors: ReadonlyMap<number, number>;
  latestProfiles: number;
  // Running sessions per engine version.
  running: ReadonlyMap<string, number>;
  today: Date;
}

export interface EngineDto {
  version: string;
  major: number;
  target: string;
  source: "store" | "env";
  state: EngineState;
  profilesPinned: number;
  profilesOnLatest: number;
  running: number;
  behindStable: boolean;
  installedAt: string;
}

function fallbackEngine(facts: EngineFacts): InstalledEngine | null {
  const latest = facts.latest;
  if (!latest) return null;
  const below = facts.engines.filter((engine) => engine.condition === "ok" && engine.major < latest.major);
  return below.reduce<InstalledEngine | null>((best, engine) => (best && best.major >= engine.major ? best : engine), null);
}

// The runnable engine of a pinned major. An older point of the major is replaced.
function isPinned(engine: InstalledEngine, facts: EngineFacts): boolean {
  return engine.condition === "ok" && (facts.pinnedMajors.get(engine.major) ?? 0) > 0;
}

export function engineState(engine: InstalledEngine, facts: EngineFacts): EngineState {
  if (engine.condition !== "ok") return engine.condition;
  if (engine.version === facts.latest?.version) return "latest";
  if (isPinned(engine, facts)) return "pinned";
  if (engine.version === fallbackEngine(facts)?.version) return "fallback";
  return "removable";
}

// Every rule that keeps the engine, in the order a refusal names them. Empty
// means the user may remove it.
export function retentionRules(engine: InstalledEngine, facts: EngineFacts): RetentionRule[] {
  const rules: RetentionRule[] = [];
  if (engine.source === "env") rules.push("env");
  if (engine.version === facts.latest?.version) rules.push("latest");
  if (isPinned(engine, facts)) rules.push("pinned");
  if ((facts.running.get(engine.version) ?? 0) > 0) rules.push("running");
  if (engine.version === fallbackEngine(facts)?.version) rules.push("fallback");
  return rules;
}

export function retentionMessage(engine: InstalledEngine, rule: RetentionRule, facts: EngineFacts): string {
  switch (rule) {
    case "env":
      return `engine ${engine.version} comes from ANTIDETECT_ENGINE_PATH and is never removed here; unset the variable instead`;
    case "latest":
      return `engine ${engine.version} is Latest, the newest installed major; ${facts.latestProfiles} profiles on Latest launch on it`;
    case "pinned":
      return `engine ${engine.version} runs Chrome ${engine.major}, which ${facts.pinnedMajors.get(engine.major) ?? 0} profiles pin; move those profiles to another version first`;
    case "running":
      return `engine ${engine.version} runs ${facts.running.get(engine.version) ?? 0} sessions; stop them first`;
    case "fallback":
      return `engine ${engine.version} is the fallback, the newest point of the major below Latest`;
  }
}

export function engineDto(engine: InstalledEngine, facts: EngineFacts): EngineDto {
  const state = engineState(engine, facts);
  return {
    version: engine.version,
    major: engine.major,
    target: engine.target,
    source: engine.source,
    state,
    profilesPinned: isPinned(engine, facts) ? (facts.pinnedMajors.get(engine.major) ?? 0) : 0,
    profilesOnLatest: state === "latest" ? facts.latestProfiles : 0,
    running: facts.running.get(engine.version) ?? 0,
    behindStable: isBehindStable(engine.nextStableDate, facts.today),
    installedAt: engine.installedAt,
  };
}
