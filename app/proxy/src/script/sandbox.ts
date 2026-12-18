// One QuickJS runtime and context that hold one script (spec 2.8, D8). The runtime has a
// memory limit, a stack limit and an interrupt handler with a deadline per call. Values cross
// the boundary as JSON text only. QuickJS calls are synchronous, so one call runs at a time.

import { getQuickJS, type QuickJSContext, type QuickJSHandle } from "quickjs-emscripten";
import { ScriptError, ScriptMemoryError, ScriptTimeoutError } from "./errors.ts";
import { HOST_FUNCTIONS, PRELUDE } from "./prelude.ts";
import type { ScriptLimits } from "./types.ts";

// 384 KB and more overflows the WebAssembly stack before QuickJS sees it (measured with 0.32.0).
const MAX_STACK_BYTES = 256 * 1024;
const HOOKS = ["acquire", "renew", "FindProxyForURL", "accept"] as const;

export type HookName = (typeof HOOKS)[number];

export interface SandboxHost {
  secret(name: string): string;
  randomString(length: number, alphabet: string | undefined): string;
  now(): number;
  log(message: string): void;
}

export interface Sandbox {
  // The meta global after a JSON round trip, or null when the script defines none.
  readonly meta: unknown;
  has(hook: HookName): boolean;
  // ctxParams null calls the hook with no ctx argument, as a PAC function.
  call(hook: HookName, args: unknown[], ctxParams: Record<string, unknown> | null, timeoutMs: number): unknown;
  dispose(): void;
}

interface ErrorDump {
  name?: unknown;
  message?: unknown;
}

function toScriptError(dump: unknown, label: string, timeoutMs: number, limits: ScriptLimits, redact: (text: string) => string): ScriptError {
  const error = (typeof dump === "object" && dump !== null ? dump : { message: String(dump) }) as ErrorDump;
  const name = typeof error.name === "string" ? error.name : "Error";
  const message = typeof error.message === "string" ? error.message : String(error.message);
  if (name === "InternalError" && message === "interrupted") {
    return new ScriptTimeoutError(`${label} ran past its ${timeoutMs} ms limit. Make the script return sooner.`);
  }
  if (name === "InternalError" && message === "out of memory") {
    const megabytes = Math.round(limits.memoryBytes / (1024 * 1024));
    return new ScriptMemoryError(`${label} went over the ${megabytes} MB memory limit. Make the script keep less data.`);
  }
  return new ScriptError(redact(`${label} threw ${name}: ${message}`));
}

function defineHostFunctions(context: QuickJSContext, host: SandboxHost): void {
  const [secretName, randomName, nowName, logName] = HOST_FUNCTIONS;
  const functions: Array<[string, (...args: QuickJSHandle[]) => QuickJSHandle | undefined]> = [
    [secretName, (name) => context.newString(host.secret(name ? context.getString(name) : ""))],
    [
      randomName,
      (length, alphabet) => {
        const count = length && context.typeof(length) === "number" ? context.getNumber(length) : Number.NaN;
        const chars = alphabet && context.typeof(alphabet) === "string" ? context.getString(alphabet) : undefined;
        return context.newString(host.randomString(count, chars));
      },
    ],
    [nowName, () => context.newNumber(host.now())],
    [
      logName,
      (message) => {
        host.log(message ? context.getString(message) : "");
        return undefined;
      },
    ],
  ];
  for (const [name, fn] of functions) {
    const handle = context.newFunction(name, fn);
    context.setProp(context.global, name, handle);
    handle.dispose();
  }
}

export async function loadSandbox(
  source: string,
  host: SandboxHost,
  limits: ScriptLimits,
  redact: (text: string) => string,
): Promise<Sandbox> {
  const quickjs = await getQuickJS();
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(MAX_STACK_BYTES);
  let deadline = 0;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const context = runtime.newContext();
  const owned: QuickJSHandle[] = [];
  const hooks = new Map<HookName, QuickJSHandle>();

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const handle of owned) handle.dispose();
    owned.length = 0;
    hooks.clear();
    context.dispose();
    runtime.dispose();
  };

  const evaluate = (code: string, label: string, timeoutMs: number, filename: string): QuickJSHandle => {
    deadline = Date.now() + timeoutMs;
    const result = context.evalCode(code, filename, { type: "global" });
    if (result.error) {
      const dump: unknown = context.dump(result.error);
      result.error.dispose();
      throw toScriptError(dump, label, timeoutMs, limits, redact);
    }
    return result.value;
  };

  const invokeWith = (fn: QuickJSHandle, invoke: QuickJSHandle, label: string, args: unknown[], ctxParams: Record<string, unknown> | null, timeoutMs: number): unknown => {
    const argsHandle = context.newString(JSON.stringify(args));
    const paramsHandle = ctxParams === null ? context.null : context.newString(JSON.stringify(ctxParams));
    deadline = Date.now() + timeoutMs;
    const result = context.callFunction(invoke, context.undefined, fn, argsHandle, paramsHandle);
    argsHandle.dispose();
    paramsHandle.dispose();
    if (result.error) {
      const dump: unknown = context.dump(result.error);
      result.error.dispose();
      throw toScriptError(dump, label, timeoutMs, limits, redact);
    }
    const text = context.getString(result.value);
    result.value.dispose();
    return JSON.parse(text) as unknown;
  };

  try {
    defineHostFunctions(context, host);
    const invoke = evaluate(PRELUDE, "The sandbox prelude", limits.lifecycleMs, "prelude.js");
    owned.push(invoke);
    evaluate(source, "The script", limits.lifecycleMs, "script.pac").dispose();
    for (const hook of HOOKS) {
      const handle = evaluate(`typeof ${hook} === "function" ? ${hook} : undefined`, `Reading ${hook}`, limits.lifecycleMs, "hooks.js");
      if (context.typeof(handle) === "function") {
        owned.push(handle);
        hooks.set(hook, handle);
      } else {
        handle.dispose();
      }
    }
    const metaReader = evaluate(`(function () { return typeof meta === "undefined" ? null : meta; })`, "Reading meta", limits.lifecycleMs, "meta.js");
    owned.push(metaReader);
    const meta = invokeWith(metaReader, invoke, "Reading meta", [], null, limits.lifecycleMs);
    return {
      meta,
      has: (hook) => hooks.has(hook),
      call(hook, args, ctxParams, timeoutMs) {
        const fn = hooks.get(hook);
        if (!fn) throw new ScriptError(`The script defines no ${hook} function, or the sandbox is disposed.`);
        return invokeWith(fn, invoke, hook, args, ctxParams, timeoutMs);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
