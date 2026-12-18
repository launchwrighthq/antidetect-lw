// Public surface of the proxy script engine (spec 2026-11-19-programmable-proxy, D7 to D9).

export { parseScript } from "./parse.ts";
export { createScriptSource } from "./source.ts";
export { testScript } from "./testScript.ts";
export { ScriptError, ScriptGuardError, ScriptMemoryError, ScriptTimeoutError } from "./errors.ts";
export { BUILTIN_SCRIPTS, type BuiltinScript } from "./builtin/index.ts";
export { REDACTED } from "./redact.ts";
export { DEFAULT_ALPHABET, type RandomBytes } from "./random.ts";
export {
  DEFAULT_SCRIPT_LIMITS,
  type ParsedScript,
  type ScriptLimits,
  type ScriptMeta,
  type ScriptSource,
  type ScriptSourceOptions,
  type ScriptTestLease,
  type ScriptTestOptions,
  type ScriptTestResult,
} from "./types.ts";
