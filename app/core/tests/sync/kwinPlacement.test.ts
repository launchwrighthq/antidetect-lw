import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createKwinPlacer } from "../../src/sync/kwinPlacement.ts";
import { KWIN_SCRIPT_NAME, kwinScript } from "../../src/sync/kwinScript.ts";

interface Recorded {
  cmd: string;
  method: string;
  objectPath: string;
  args: string[];
  script?: string;
}

const ENTRIES = [
  { windowClass: "antidetect-lw-00000000", bounds: { x: 0, y: 0, width: 960, height: 1050 } },
  { windowClass: "antidetect-lw-22ab33cd", bounds: { x: 960, y: 0, width: 960, height: 1050 } },
];

// A fake session D-Bus: it answers the gdbus calls of the KWin scripting interface and
// records each call, with the script text read at load time.
function fakeDbus(options: { loadReply?: string; finishAfterPolls?: number; failMethod?: string } = {}) {
  const calls: Recorded[] = [];
  let loaded = false;
  let polls = 0;
  let firstPoll: () => void = () => undefined;
  const polled = new Promise<void>((resolve) => {
    firstPoll = resolve;
  });
  const run = async (cmd: string, args: string[]): Promise<string> => {
    const method = args[args.indexOf("--method") + 1] ?? "";
    const objectPath = args[args.indexOf("--object-path") + 1] ?? "";
    const rest = args.slice(args.indexOf("--method") + 2);
    const record: Recorded = { cmd, method, objectPath, args: rest };
    calls.push(record);
    if (method === options.failMethod) throw new Error(`gdbus ${method} failed: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown`);
    if (method === "org.kde.kwin.Scripting.unloadScript") {
      const was = loaded;
      loaded = false;
      return `(${was},)\n`;
    }
    if (method === "org.kde.kwin.Scripting.loadScript") {
      record.script = await readFile(rest[0] ?? "", "utf8");
      loaded = true;
      return options.loadReply ?? "(int32 7,)\n";
    }
    if (method === "org.kde.kwin.Script.run") return "()\n";
    if (method === "org.kde.kwin.Scripting.isScriptLoaded") {
      polls += 1;
      firstPoll();
      if (polls > (options.finishAfterPolls ?? 1)) loaded = false;
      return `(${loaded},)\n`;
    }
    throw new Error(`unexpected D-Bus method ${method}`);
  };
  return { run, calls, polled };
}

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "kwin-placement-test-"));
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(folder, { recursive: true, force: true });
});

describe("createKwinPlacer", () => {
  it("loads the script over D-Bus, runs it, waits for its self-unload and removes the temp file", async () => {
    const dbus = fakeDbus();
    const placer = createKwinPlacer({ run: dbus.run, tmpDir: folder });
    expect(await placer.place(ENTRIES)).toBe(2);
    expect(dbus.calls.map((c) => [c.cmd, c.objectPath, c.method])).toEqual([
      ["gdbus", "/Scripting", "org.kde.kwin.Scripting.unloadScript"],
      ["gdbus", "/Scripting", "org.kde.kwin.Scripting.loadScript"],
      ["gdbus", "/Scripting/Script7", "org.kde.kwin.Script.run"],
      ["gdbus", "/Scripting", "org.kde.kwin.Scripting.isScriptLoaded"],
      ["gdbus", "/Scripting", "org.kde.kwin.Scripting.isScriptLoaded"],
    ]);
    const load = dbus.calls[1];
    expect(load?.args[0]?.startsWith(folder)).toBe(true);
    expect(load?.args[1]).toBe(KWIN_SCRIPT_NAME);
    expect(load?.script).toBe(kwinScript(ENTRIES));
    expect(await readdir(folder)).toEqual([]);
  });

  it("sends the session bus flag and the KWin service on every call", async () => {
    const dbus = fakeDbus();
    const calls: string[][] = [];
    await createKwinPlacer({
      run: (cmd, args) => {
        calls.push(args);
        return dbus.run(cmd, args);
      },
      tmpDir: folder,
    }).place(ENTRIES);
    for (const args of calls) expect(args.slice(0, 4)).toEqual(["call", "--session", "--dest", "org.kde.KWin"]);
  });

  it("writes a script that matches resourceClass and sets frameGeometry", () => {
    const script = kwinScript(ENTRIES);
    expect(script).toContain("workspace.windowList()");
    expect(script).toContain("String(window.resourceClass)");
    expect(script).toContain("window.frameGeometry =");
    expect(script).toContain('"windowClass":"antidetect-lw-00000000"');
    expect(script).toContain('"bounds":{"x":960,"y":0,"width":960,"height":1050}');
    expect(script).toContain(`"unloadScript", "${KWIN_SCRIPT_NAME}"`);
  });

  it("refuses a window class that is not a plain name", () => {
    expect(() => kwinScript([{ windowClass: 'x"); evil("', bounds: { x: 0, y: 0, width: 10, height: 10 } }])).toThrow(/not a plain class name/);
  });

  it("throws with context when the D-Bus service is missing", async () => {
    const dbus = fakeDbus({ failMethod: "org.kde.kwin.Scripting.unloadScript" });
    await expect(createKwinPlacer({ run: dbus.run, tmpDir: folder }).place(ENTRIES)).rejects.toThrow(/unloadScript failed/);
    expect(await readdir(folder)).toEqual([]);
  });

  it("throws when KWin refuses the script", async () => {
    const dbus = fakeDbus({ loadReply: "(-1,)\n" });
    await expect(createKwinPlacer({ run: dbus.run, tmpDir: folder }).place(ENTRIES)).rejects.toThrow(/refused the script/);
  });

  it("unloads the script and throws when the run fails", async () => {
    const dbus = fakeDbus({ failMethod: "org.kde.kwin.Script.run" });
    await expect(createKwinPlacer({ run: dbus.run, tmpDir: folder }).place(ENTRIES)).rejects.toThrow(/Script.run failed/);
    expect(dbus.calls.at(-1)?.method).toBe("org.kde.kwin.Scripting.unloadScript");
  });

  it("unloads the script and throws when it does not finish in 3 s", async () => {
    vi.useFakeTimers();
    const dbus = fakeDbus({ finishAfterPolls: Number.POSITIVE_INFINITY });
    const placing = createKwinPlacer({ run: dbus.run, tmpDir: folder }).place(ENTRIES);
    const outcome = expect(placing).rejects.toThrow(/did not finish in 3000 ms/);
    await dbus.polled;
    await vi.advanceTimersByTimeAsync(3_500);
    await outcome;
    expect(dbus.calls.at(-1)?.method).toBe("org.kde.kwin.Scripting.unloadScript");
  });

  it("makes no D-Bus call for no entry", async () => {
    const dbus = fakeDbus();
    expect(await createKwinPlacer({ run: dbus.run, tmpDir: folder }).place([])).toBe(0);
    expect(dbus.calls).toEqual([]);
  });
});
