// Errors of the proxy script engine (spec 2026-11-19-programmable-proxy, 2.8).
// Every message is redacted: it never holds a secret value.

export class ScriptError extends Error {
  override name = "ScriptError";
}

// A call ran past its deadline. The lease manager maps it to the fault "timeout".
export class ScriptTimeoutError extends ScriptError {
  override name = "ScriptTimeoutError";
}

// A call went over the memory limit of its QuickJS runtime.
export class ScriptMemoryError extends ScriptError {
  override name = "ScriptMemoryError";
}

// The guard (D9) refused a lease that the script returned.
export class ScriptGuardError extends ScriptError {
  override name = "ScriptGuardError";
}
