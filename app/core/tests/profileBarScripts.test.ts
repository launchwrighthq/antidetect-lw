// The KWin runner, the tab order of the profile bar (one-window spec 2.12) and the queue of the
// shell requests (spec 2.4).

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BarTabs } from "../src/profileBar/barTabs.ts";
import { createShellRequests } from "../src/profileBar/shellRequests.ts";
import { createKwinRunner } from "../src/sync/kwinPlacement.ts";
import type { KwinScript } from "../src/sync/kwinScript.ts";

function script(name: string): KwinScript {
  return { name, source: `// ${name}\n` };
}

describe("the KWin runner", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "kwin-runner-test-"));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it("loads each script under its own name, one run at a time", async () => {
    const order: string[] = [];
    let active = 0;
    let most = 0;
    const loaded = new Set<string>();
    const run = async (_cmd: string, args: string[]): Promise<string> => {
      const method = args[args.indexOf("--method") + 1] ?? "";
      const rest = args.slice(args.indexOf("--method") + 2);
      if (method.endsWith(".unloadScript")) {
        loaded.delete(rest[0] ?? "");
        return "(true,)\n";
      }
      if (method.endsWith(".loadScript")) {
        active += 1;
        most = Math.max(most, active);
        order.push(`${rest[1]}:${(await readFile(rest[0] ?? "", "utf8")).length > 0}`);
        loaded.add(rest[1] ?? "");
        return "(int32 3,)\n";
      }
      if (method.endsWith(".run")) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        loaded.clear();
        active -= 1;
        return "()\n";
      }
      if (method.endsWith(".isScriptLoaded")) return `(${loaded.has(rest[0] ?? "")},)\n`;
      throw new Error(`unexpected D-Bus method ${method}`);
    };
    const runner = createKwinRunner({ run, tmpDir: folder });
    await Promise.all([runner.run(script("antidetect-lw-first")), runner.run(script("antidetect-lw-second"))]);
    expect(order).toEqual(["antidetect-lw-first:true", "antidetect-lw-second:true"]);
    expect(most).toBe(1);
  });

  it("gives each caller the error of its own run and runs the next script", async () => {
    let loads = 0;
    const run = async (_cmd: string, args: string[]): Promise<string> => {
      const method = args[args.indexOf("--method") + 1] ?? "";
      if (method.endsWith(".unloadScript")) return "(false,)\n";
      if (method.endsWith(".loadScript")) {
        loads += 1;
        return loads === 1 ? "(-1,)\n" : "(int32 4,)\n";
      }
      if (method.endsWith(".run")) return "()\n";
      if (method.endsWith(".isScriptLoaded")) return "(false,)\n";
      throw new Error(`unexpected D-Bus method ${method}`);
    };
    const runner = createKwinRunner({ run, tmpDir: folder });
    const first = runner.run(script("antidetect-lw-first"));
    const second = runner.run(script("antidetect-lw-second"));
    await expect(first).rejects.toThrow(/refused the script/);
    await expect(second).resolves.toBeUndefined();
  });
});

describe("profile bar tabs", () => {
  function three(): BarTabs {
    const tabs = new BarTabs();
    for (const id of ["a", "b", "c"]) tabs.set(id, "running");
    return tabs;
  }

  it("steps with wrap, and with no active tab starts at an end", () => {
    const tabs = three();
    expect(tabs.stepTarget("next")?.id).toBe("a");
    expect(tabs.stepTarget("previous")?.id).toBe("c");
    tabs.activeId = "c";
    expect(tabs.stepTarget("next")?.id).toBe("a");
    tabs.activeId = "a";
    expect(tabs.stepTarget("previous")?.id).toBe("c");
    expect(new BarTabs().stepTarget("next")).toBeUndefined();
  });

  it("finds tab n from 1 and nothing past the end", () => {
    const tabs = three();
    expect(tabs.at(1)?.id).toBe("a");
    expect(tabs.at(3)?.id).toBe("c");
    expect(tabs.at(4)).toBeUndefined();
    expect(tabs.at(0)).toBeUndefined();
  });

  it("keeps the place of a relaunched tab, and makes the left tab active after a remove", () => {
    const tabs = three();
    tabs.set("b", "stopped");
    tabs.set("b", "launching");
    expect(tabs.list()).toEqual([
      { id: "a", state: "running" },
      { id: "b", state: "launching" },
      { id: "c", state: "running" },
    ]);
    tabs.activeId = "b";
    tabs.remove("b");
    expect(tabs.activeId).toBe("a");
    tabs.remove("a");
    expect(tabs.activeId).toBe("c");
    tabs.remove("c");
    expect(tabs.activeId).toBeNull();
  });
});

describe("shell requests", () => {
  it("gives a queued request to the next poll once, and null at the deadline", async () => {
    const requests = createShellRequests();
    requests.push({ kind: "showMain", token: "t1" });
    expect(await requests.next(0)).toEqual({ kind: "showMain", token: "t1" });
    expect(await requests.next(20)).toBeNull();
  });

  it("wakes the first waiting poll only, and a dropped poll takes nothing", async () => {
    const requests = createShellRequests();
    const dropped = new AbortController();
    const gone = requests.next(5000, dropped.signal);
    dropped.abort();
    expect(await gone).toBeNull();
    const first = requests.next(5000);
    const second = requests.next(50);
    requests.push({ kind: "showMain" });
    expect(await first).toEqual({ kind: "showMain" });
    expect(await second).toBeNull();
  });

  it("drops a request older than an activation token", async () => {
    let now = 0;
    const requests = createShellRequests(() => now);
    requests.push({ kind: "showMain", token: "old" });
    now = 5001;
    expect(await requests.next(0)).toBeNull();
  });
});
