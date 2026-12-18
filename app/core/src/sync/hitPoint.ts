// The point where a follower presses its match (window-synchronizer spec 2.4,
// D3, D8). The point lies in the visible part of the match, and the page hit
// test there must land on the match. A random point of a large box, such as
// body, would hit any control inside it, so a guess never replaces this test.

import type { Box, Point, TargetDescriptor } from "@antidetect/contracts";
import { runScript, type EngineController, type LocatorTarget } from "@antidetect/mcp";

// A copy of ACTIVE in the engine probe (target_probe.cc). The probe names the
// nearest ancestor with one of these roles, so a hit on a child counts.
const ACTIVE_ROLES = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "slider", "spinbutton", "option",
  "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "switch", "listbox", "treeitem", "gridcell",
]);

const GRID_STEPS = 9;
// The share of the hit points nearest the centre of the hit area that a hand picks from.
const CENTRE_SHARE = 0.3;

// The script runs in the isolated world of the match's frame. It tests a grid
// over the visible part of the box and gives each hit as an offset from the
// box corner, so the caller places it in top-level viewport pixels.
const HIT_SCRIPT = String.raw`(el, arg) => {
  const r = el.getBoundingClientRect();
  const left = Math.max(r.left, 0);
  const top = Math.max(r.top, 0);
  const right = Math.min(r.left + r.width, innerWidth);
  const bottom = Math.min(r.top + r.height, innerHeight);
  if (right - left < 1 || bottom - top < 1) return [];
  const deep = (x, y) => {
    let hit = document.elementFromPoint(x, y);
    while (hit && hit.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };
  const takes = (hit) => {
    for (let n = hit; n; n = arg.inner ? n.parentElement || (n.getRootNode() && n.getRootNode().host) || null : null) {
      if (n === el) return true;
    }
    return false;
  };
  const out = [];
  for (let i = 0; i < arg.steps; i += 1) {
    for (let j = 0; j < arg.steps; j += 1) {
      const x = left + ((right - left) * (i + 0.5)) / arg.steps;
      const y = top + ((bottom - top) * (j + 0.5)) / arg.steps;
      if (takes(deep(x, y))) out.push({ x: x - r.left, y: y - r.top });
    }
  }
  return out;
}`;

// An active or editable target takes a hit on any of its children. Any other
// target is the deepest element under the leader's pointer, so only a hit on
// itself is the same press.
export function takesChildHits(d: TargetDescriptor): boolean {
  return d.editable || (d.role !== null && ACTIVE_ROLES.has(d.role));
}

// The hit points in top-level viewport pixels that lie inside clip. box is the
// top-level box of the match that the caller read last.
export async function hitPoints(controller: EngineController, target: LocatorTarget, box: Box, clip: Box, inner: boolean): Promise<Point[]> {
  const json = await runScript(controller, { ...target, op: "evaluate", arg: { inner, steps: GRID_STEPS } }, HIT_SCRIPT);
  // The match left the page since the search.
  if (json["found"] === false) return [];
  const offsets = json["value"];
  if (!Array.isArray(offsets)) throw new Error(`the hit test of ${target.selector} returned ${JSON.stringify(offsets)}`);
  return (offsets as Point[])
    .map((offset) => ({ x: box.x + offset.x, y: box.y + offset.y }))
    .filter((point) => inside(point, clip));
}

function inside(point: Point, box: Box): boolean {
  return point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
}

// A random point of the hit points nearest their centre, as a hand aims at the
// middle of what it sees.
export function pickPoint(points: readonly Point[], random: () => number): Point {
  const centre = {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
  const near = [...points].sort((a, b) => distance(a, centre) - distance(b, centre));
  const pool = near.slice(0, Math.max(1, Math.ceil(near.length * CENTRE_SHARE)));
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
