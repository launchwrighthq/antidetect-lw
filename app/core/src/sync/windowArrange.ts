// Arranges the visible windows of a sync in the work area of the leader's display
// (window-synchronizer spec 2.10, D12). The engine sizes every window and places it where the
// platform lets a client place itself. On KDE Plasma Wayland the KWin placer places the rest by
// window class. On another Wayland desktop the windows keep their new sizes and the result
// carries the placement_unsupported notice.

import type { WindowBounds } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";
import type { KwinPlacer } from "./kwinPlacement.ts";
import type { KwinPlacement } from "./kwinScript.ts";

export type SyncLayout = "grid" | "leader-left";

export interface ArrangeWindow {
  profileId: string;
  controller: EngineController;
  windowClass: string | null;
}

export interface ArrangeInput {
  layout: SyncLayout;
  // The leader first, then the visible followers. Hidden followers are never arranged.
  windows: ArrangeWindow[];
  env: NodeJS.ProcessEnv;
  kwin: KwinPlacer;
}

export interface ArrangeResult {
  positioned: number;
  sized: number;
  notice: "placement_unsupported" | null;
  // The KWin failure behind a placement_unsupported notice, for the caller's log.
  placementError: string | null;
}

// Equal cells, filled row by row: 2 windows in 2 columns, 3 or 4 in 2 by 2, 5 to 9 in 3 columns.
// An area taller than wide, such as the right half of leader-left, takes fewer columns: 2 or 3
// windows in 1 column, 4 to 8 in 2. A browser window has a minimum width near 500 px, so a
// narrow column makes windows overlap.
function gridCells(area: WindowBounds, count: number): WindowBounds[] {
  if (count <= 0) return [];
  const columns = area.height > area.width ? Math.max(1, Math.floor(Math.sqrt(count))) : Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const edgeX = (column: number) => area.x + Math.round((column * area.width) / columns);
  const edgeY = (row: number) => area.y + Math.round((row * area.height) / rows);
  return Array.from({ length: count }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return { x: edgeX(column), y: edgeY(row), width: edgeX(column + 1) - edgeX(column), height: edgeY(row + 1) - edgeY(row) };
  });
}

export function computeCells(layout: SyncLayout, workArea: WindowBounds, count: number): WindowBounds[] {
  if (layout === "grid" || count <= 0) return gridCells(workArea, count);
  const leftWidth = Math.round(workArea.width / 2);
  const leader = { x: workArea.x, y: workArea.y, width: leftWidth, height: workArea.height };
  const right = { x: workArea.x + leftWidth, y: workArea.y, width: workArea.width - leftWidth, height: workArea.height };
  return [leader, ...gridCells(right, count - 1)];
}

// A window that stays larger than its cell, as at the platform's minimum size, overlaps
// the next cell and does not count as sized. 2 px covers the rounding of a scaled display.
function fits(actual: WindowBounds, cell: WindowBounds): boolean {
  return actual.width <= cell.width + 2 && actual.height <= cell.height + 2;
}

export function isKdeWayland(env: NodeJS.ProcessEnv): boolean {
  const desktops = (env.XDG_CURRENT_DESKTOP ?? "").split(":");
  return desktops.includes("KDE") && Boolean(env.WAYLAND_DISPLAY);
}

async function placeWithKwin(
  unplaced: Array<{ window: ArrangeWindow; bounds: WindowBounds }>,
  input: ArrangeInput,
): Promise<{ placed: number; error: string | null }> {
  const entries: KwinPlacement[] = [];
  for (const { window, bounds } of unplaced) {
    if (window.windowClass === null) return { placed: 0, error: `profile ${window.profileId} has no window class` };
    entries.push({ windowClass: window.windowClass, bounds });
  }
  try {
    return { placed: await input.kwin.place(entries), error: null };
  } catch (error) {
    return { placed: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function arrangeWindows(input: ArrangeInput): Promise<ArrangeResult> {
  const leader = input.windows[0];
  if (!leader) return { positioned: 0, sized: 0, notice: null, placementError: null };
  const { workArea } = await leader.controller.call("getWindowBounds", {});
  const cells = computeCells(input.layout, workArea, input.windows.length);
  let positioned = 0;
  let sized = 0;
  const unplaced: Array<{ window: ArrangeWindow; bounds: WindowBounds }> = [];
  for (const [index, window] of input.windows.entries()) {
    const bounds = cells[index];
    if (!bounds) throw new Error(`arrange: no ${input.layout} cell for window ${index + 1} of ${input.windows.length}`);
    const result = await window.controller.call("setWindowBounds", { bounds });
    if (fits(result.bounds, bounds)) sized += 1;
    if (result.positioned) positioned += 1;
    else unplaced.push({ window, bounds });
  }
  if (unplaced.length === 0) return { positioned, sized, notice: null, placementError: null };
  if (!isKdeWayland(input.env)) return { positioned, sized, notice: "placement_unsupported", placementError: null };
  const kwin = await placeWithKwin(unplaced, input);
  if (kwin.error !== null) return { positioned, sized, notice: "placement_unsupported", placementError: kwin.error };
  return { positioned: positioned + kwin.placed, sized, notice: null, placementError: null };
}
