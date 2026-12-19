// The parity test of client-languages spec 2.3 and D4: each Python export, public member and error
// code has a Node counterpart of the camelCase name, or a row in parity-exclusions.json.
// python3 -I reads the Python source with ast, so no Python package needs to be installed.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as api from "../src/index.ts";
import { ERROR_CLASSES } from "../src/errors.ts";
import { Keyboard, Mouse, Touch } from "../src/input_devices.ts";
import type { TabOwner } from "../src/tab.ts";
import * as testing from "../src/testing.ts";
import { CODE_BY_STATUS, type Transport } from "../src/transport.ts";
import type { CapturedRequest, DialogRecord } from "../src/types/results.ts";

const PYTHON_PACKAGE = fileURLToPath(new URL("../../antidetect-client-python/python/antidetect_client_python", import.meta.url));
const SURFACE_SCRIPT = fileURLToPath(new URL("./parity/python_surface.py", import.meta.url));
const EXCLUSIONS_FILE = new URL("./parity-exclusions.json", import.meta.url);

interface PythonSurface {
  exports: string[];
  testing: string[];
  classes: Record<string, string[]>;
  errorClasses: Record<string, string>;
  codeByStatus: Record<string, string>;
}

interface Exclusion {
  name: string;
  reason: string;
}

const surface = JSON.parse(execFileSync("python3", ["-I", SURFACE_SCRIPT, PYTHON_PACKAGE], { encoding: "utf8" })) as PythonSurface;
const exclusions = JSON.parse(readFileSync(EXCLUSIONS_FILE, "utf8")) as Exclusion[];
const excluded = new Map(exclusions.map((row) => [row.name, row.reason]));
const usedExclusions = new Set<string>();

function camel(name: string): string {
  return name.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
}

/** True when the Python name has an exclusion row, which the stale-row test then counts as used. */
function isExcluded(name: string): boolean {
  if (!excluded.has(name)) return false;
  usedExclusions.add(name);
  return true;
}

const stub = {} as never;
const entry = { requestId: "r1", seq: 1, state: "complete", method: "GET", url: "u", redirects: [], resourceType: "fetch", source: "document", requestHeaders: [], bodyState: "complete", bodySize: 0, startedAt: 0 } satisfies CapturedRequest;
const dialogRecord = { seq: 1, type: "alert", message: "m", url: "u", action: "dismiss", outcome: "dismissed", openedAt: 0 } as DialogRecord;

/** One Node object per Python class. A static member counts, so the class goes in too. */
async function nodeObjects(): Promise<Record<string, [object, object]>> {
  const fake = new testing.FakeSession();
  const request = new api.Request(entry);
  const objects: Record<string, object> = {
    Capture: new api.Capture(stub, 0),
    Client: new api.Client(),
    Dialog: new api.Dialog(dialogRecord),
    Downloads: new api.Downloads(stub),
    Frame: new api.Frame(stub, { frameId: "f1", url: "u" } as never),
    Locator: new api.Locator(stub, "x"),
    NavigationResult: new api.NavigationResult("u"),
    NavigationWait: new api.NavigationWait(stub, "load", 1),
    PopupWait: new api.PopupWait(stub, 1),
    ProviderProxy: new api.ProviderProxy({ provider: "iproyal", country: "US" }),
    Proxy: new api.Proxy({ type: "HTTP", host: "h", port: 1 }),
    Request: request,
    Response: new api.Response(request, Buffer.alloc(0), false),
    ResponseWait: new api.ResponseWait(stub, "u", {}, 1),
    ScriptProxy: new api.ScriptProxy({ scriptId: "s1" }),
    Session: new api.Session({} as Transport, "p", false),
    Tab: new api.Tab({ profileId: "p" } as TabOwner, { id: "t", windowId: "w" } as never),
    Keyboard: new Keyboard(stub),
    Mouse: new Mouse(stub),
    Touch: new Touch(stub),
    FakeSession: fake,
    FakeTab: (await fake.tabs())[0]!,
    FakeClient: new testing.FakeClient(),
    FakeElement: new testing.FakeElement("x", null),
    FakeExchange: new testing.FakeExchange({ url: "u" }),
  };
  for (const [name, value] of Object.entries(api)) {
    if (value === api.AntidetectError || (typeof value === "function" && value.prototype instanceof api.AntidetectError)) {
      objects[name] = new (value as typeof api.AntidetectError)("code", "message", null);
    }
  }
  return Object.fromEntries(Object.entries(objects).map(([name, value]) => [name, [value, value.constructor]]));
}

describe("parity with the Python client", () => {
  it("gives a Node export for each Python __all__ name", () => {
    const missing = surface.exports.filter((name) => !(name in api) && !isExcluded(name));
    expect(missing).toEqual([]);
  });

  it("gives a Node testing export for each Python testing class", () => {
    const missing = surface.testing.filter((name) => !(name in testing) && !isExcluded(name));
    expect(missing).toEqual([]);
  });

  it("gives each public Python member a camelCase Node member", async () => {
    const objects = await nodeObjects();
    expect(surface.classes.Session?.length).toBeGreaterThan(50);
    expect(Object.keys(surface.classes).filter((name) => objects[name] === undefined)).toEqual([]);
    const missing: string[] = [];
    for (const [className, members] of Object.entries(surface.classes)) {
      const [instance, constructor] = objects[className]!;
      for (const member of members) {
        const name = camel(member);
        if (name in instance || name in constructor || isExcluded(`${className}.${member}`)) continue;
        missing.push(`${className}.${member} (Node ${name})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("maps each error code to the error class of the same name", () => {
    const node = Object.fromEntries(Object.entries(ERROR_CLASSES).map(([code, value]) => [code, value.name]));
    expect(node).toEqual(surface.errorClasses);
    expect(Object.fromEntries(Object.entries(CODE_BY_STATUS).map(([status, code]) => [String(status), code]))).toEqual(surface.codeByStatus);
  });

  it("gives each exclusion row a reason and a use", async () => {
    // The other tests of this file run first and mark the rows they used.
    for (const row of exclusions) expect(row.reason.trim(), row.name).not.toBe("");
    expect(exclusions.map((row) => row.name).filter((name) => !usedExclusions.has(name))).toEqual([]);
  });
});
