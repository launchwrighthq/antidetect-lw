import { describe, expect, it } from "vitest";
import type { WindowBounds } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";
import { arrangeWindows, computeCells, type SyncLayout } from "../../src/sync/windowArrange.ts";
import type { KwinPlacer } from "../../src/sync/kwinPlacement.ts";
import type { KwinPlacement } from "../../src/sync/kwinScript.ts";

const workArea: WindowBounds = { x: 0, y: 30, width: 1920, height: 1050 };

const X11_ENV = { XDG_CURRENT_DESKTOP: "KDE", DISPLAY: ":1" };
const KDE_WAYLAND_ENV = { XDG_CURRENT_DESKTOP: "KDE", WAYLAND_DISPLAY: "wayland-1" };
const GNOME_WAYLAND_ENV = { XDG_CURRENT_DESKTOP: "ubuntu:GNOME", WAYLAND_DISPLAY: "wayland-1" };

function area(cells: WindowBounds[]): number {
  return cells.reduce((sum, cell) => sum + cell.width * cell.height, 0);
}

function overlaps(a: WindowBounds, b: WindowBounds): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function expectInsideWithoutOverlap(cells: WindowBounds[]): void {
  for (const cell of cells) {
    expect(cell.x).toBeGreaterThanOrEqual(workArea.x);
    expect(cell.y).toBeGreaterThanOrEqual(workArea.y);
    expect(cell.x + cell.width).toBeLessThanOrEqual(workArea.x + workArea.width);
    expect(cell.y + cell.height).toBeLessThanOrEqual(workArea.y + workArea.height);
  }
  cells.forEach((a, i) => cells.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
}

describe("computeCells", () => {
  it.each([
    [1, 1, 1],
    [2, 2, 1],
    [3, 2, 2],
    [4, 2, 2],
    [5, 3, 2],
    [6, 3, 2],
    [7, 3, 3],
  ])("grid of %i windows uses %i columns and %i rows, leader in the first cell", (count, columns, rows) => {
    const cells = computeCells("grid", workArea, count);
    expect(cells).toHaveLength(count);
    expect(cells[0]).toEqual({ x: 0, y: 30, width: Math.round(1920 / columns), height: Math.round(1050 / rows) });
    expect(new Set(cells.map((c) => c.x)).size).toBe(Math.min(columns, count));
    expect(new Set(cells.map((c) => c.y)).size).toBe(rows);
    expectInsideWithoutOverlap(cells);
    if (count === columns * rows) expect(area(cells)).toBe(workArea.width * workArea.height);
  });

  it("gives 2 grid windows the two halves", () => {
    expect(computeCells("grid", workArea, 2)).toEqual([
      { x: 0, y: 30, width: 960, height: 1050 },
      { x: 960, y: 30, width: 960, height: 1050 },
    ]);
  });

  it.each([1, 2, 3, 4, 5, 6, 7])("leader-left with %i windows gives the leader the left half", (count) => {
    const cells = computeCells("leader-left", workArea, count);
    expect(cells).toHaveLength(count);
    expect(cells[0]).toEqual({ x: 0, y: 30, width: 960, height: 1050 });
    const followers = cells.slice(1);
    for (const cell of followers) expect(cell.x).toBeGreaterThanOrEqual(960);
    expect(followers).toEqual(computeCells("grid", { x: 960, y: 30, width: 960, height: 1050 }, count - 1));
    expectInsideWithoutOverlap(cells);
  });

  it("stacks 2 or 3 leader-left followers in one column of the right half, which is taller than wide", () => {
    expect(computeCells("leader-left", workArea, 3).slice(1)).toEqual([
      { x: 960, y: 30, width: 960, height: 525 },
      { x: 960, y: 555, width: 960, height: 525 },
    ]);
    expect(computeCells("leader-left", workArea, 4).slice(1)).toEqual([
      { x: 960, y: 30, width: 960, height: 350 },
      { x: 960, y: 380, width: 960, height: 350 },
      { x: 960, y: 730, width: 960, height: 350 },
    ]);
    expect(computeCells("leader-left", workArea, 5).slice(1).map((cell) => cell.width)).toEqual([480, 480, 480, 480]);
  });

  it("gives no cell for no window", () => {
    expect(computeCells("grid", workArea, 0)).toEqual([]);
    expect(computeCells("leader-left", workArea, 0)).toEqual([]);
  });
});

interface StubWindow {
  profileId: string;
  controller: EngineController;
  windowClass: string | null;
  setCalls: WindowBounds[];
}

// minWidth acts as the browser's minimum window width: a narrower cell leaves the window wider.
function stubWindow(profileId: string, positioned: boolean, minWidth = 0): StubWindow {
  const setCalls: WindowBounds[] = [];
  const call = async (method: string, params: { bounds?: WindowBounds }) => {
    if (method === "getWindowBounds") return { bounds: { x: 0, y: 0, width: 800, height: 600 }, workArea, positioned };
    if (method === "setWindowBounds" && params.bounds) {
      setCalls.push(params.bounds);
      return { bounds: { ...params.bounds, width: Math.max(params.bounds.width, minWidth) }, positioned };
    }
    throw new Error(`unexpected engine call ${method}`);
  };
  const controller = { call, pointAt: async () => ({ ok: true }), keyboard: async () => ({ ok: true }) };
  return { profileId, controller: controller as unknown as EngineController, windowClass: `antidetect-lw-${profileId}`, setCalls };
}

function recordingPlacer(outcome: "ok" | "fail" = "ok"): KwinPlacer & { calls: KwinPlacement[][] } {
  const calls: KwinPlacement[][] = [];
  return {
    calls,
    async place(entries) {
      calls.push(entries);
      if (outcome === "fail") throw new Error("gdbus org.kde.kwin.Scripting.loadScript failed: no such service");
      return entries.length;
    },
  };
}

async function arrange(layout: SyncLayout, windows: StubWindow[], env: NodeJS.ProcessEnv, kwin: KwinPlacer) {
  return arrangeWindows({ layout, windows, env, kwin });
}

describe("arrangeWindows", () => {
  it("positions every window through the engine on X11 and leaves KWin alone", async () => {
    const windows = ["aaaa1111", "bbbb2222", "cccc3333"].map((id) => stubWindow(id, true));
    const kwin = recordingPlacer();
    const result = await arrange("grid", windows, X11_ENV, kwin);
    expect(result).toEqual({ positioned: 3, sized: 3, notice: null, placementError: null });
    const cells = computeCells("grid", workArea, 3);
    windows.forEach((window, index) => expect(window.setCalls).toEqual([cells[index]]));
    expect(kwin.calls).toEqual([]);
  });

  it("counts a window that stays wider than its cell as not sized", async () => {
    const windows = ["aaaa1111", "bbbb2222", "cccc3333", "dddd4444", "eeee5555"].map((id) => stubWindow(id, true, 508));
    const result = await arrange("leader-left", windows, X11_ENV, recordingPlacer());
    expect(result).toEqual({ positioned: 5, sized: 1, notice: null, placementError: null });
  });

  it("places the windows by class through KWin on KDE Wayland", async () => {
    const windows = ["aaaa1111", "bbbb2222", "cccc3333"].map((id) => stubWindow(id, false));
    const kwin = recordingPlacer();
    const result = await arrange("leader-left", windows, KDE_WAYLAND_ENV, kwin);
    expect(result).toEqual({ positioned: 3, sized: 3, notice: null, placementError: null });
    const cells = computeCells("leader-left", workArea, 3);
    expect(kwin.calls).toEqual([
      windows.map((window, index) => ({ windowClass: window.windowClass, bounds: cells[index] })),
    ]);
  });

  it("falls back to size only with the notice when KWin placement fails", async () => {
    const windows = ["aaaa1111", "bbbb2222"].map((id) => stubWindow(id, false));
    const result = await arrange("grid", windows, KDE_WAYLAND_ENV, recordingPlacer("fail"));
    expect(result.positioned).toBe(0);
    expect(result.sized).toBe(2);
    expect(result.notice).toBe("placement_unsupported");
    expect(result.placementError).toContain("loadScript failed");
  });

  it("keeps the sizes and gives the notice on GNOME Wayland", async () => {
    const windows = ["aaaa1111", "bbbb2222", "cccc3333", "dddd4444"].map((id) => stubWindow(id, false));
    const kwin = recordingPlacer();
    const result = await arrange("grid", windows, GNOME_WAYLAND_ENV, kwin);
    expect(result).toEqual({ positioned: 0, sized: 4, notice: "placement_unsupported", placementError: null });
    for (const window of windows) expect(window.setCalls).toHaveLength(1);
    expect(kwin.calls).toEqual([]);
  });

  it("gives the notice on KDE Wayland when a window has no class", async () => {
    const windows = [stubWindow("aaaa1111", false), { ...stubWindow("bbbb2222", false), windowClass: null }];
    const kwin = recordingPlacer();
    const result = await arrange("grid", windows, KDE_WAYLAND_ENV, kwin);
    expect(result.notice).toBe("placement_unsupported");
    expect(result.placementError).toContain("bbbb2222");
    expect(kwin.calls).toEqual([]);
  });

  it("reads the work area from the leader only", async () => {
    const leader = stubWindow("aaaa1111", true);
    const follower = stubWindow("bbbb2222", true);
    const followerCall = follower.controller.call;
    const methods: string[] = [];
    follower.controller.call = (async (method: string, params: unknown) => {
      methods.push(method);
      return (followerCall as (m: string, p: unknown) => Promise<unknown>)(method, params);
    }) as EngineController["call"];
    await arrange("grid", [leader, follower], X11_ENV, recordingPlacer());
    expect(methods).toEqual(["setWindowBounds"]);
  });
});
