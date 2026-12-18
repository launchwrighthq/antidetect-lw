// Items that keep a fixed number of lines (home-layout spec 2.5, T5 and T7). useLineFit
// measures the children of a box that carry `data-fit-item`, and the one `data-fit-more` child
// that stands for the rest. A child past the count gets `data-fit-out`, which chipLines.css
// takes out of the flow and keeps measurable.

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Chip } from "./layout.tsx";
import "./chipLines.css";

const CHIP_LINES = 2;

export interface ChipLineItem {
  key: string;
  // The text of the chip, listed in the title of the `+N` chip when the chip is hidden.
  label: string;
  node: ReactNode;
}

export function ChipLines({ items, className }: { items: readonly ChipLineItem[]; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useLineFit(box, CHIP_LINES, items.length, items.map((item) => item.label).join("\n"));
  const hidden = items.slice(shown);
  return (
    <div ref={box} className={className ? `chip-lines ${className}` : "chip-lines"}>
      {items.map((item, index) => (
        <span key={item.key} className="chip-lines-item" data-fit-item="" data-fit-out={index < shown ? undefined : ""}>
          {item.node}
        </span>
      ))}
      {/* Always drawn, so its width is known before a chip has to give way to it. */}
      <span
        className="chip-lines-item chip-lines-more"
        data-fit-more=""
        data-fit-out={hidden.length > 0 ? undefined : ""}
        aria-hidden={hidden.length > 0 ? undefined : true}
      >
        <Chip title={hidden.map((item) => item.label).join(", ")}>{`+${Math.max(hidden.length, 1)}`}</Chip>
      </span>
    </div>
  );
}

// The count of items to show. jsdom has no ResizeObserver and no layout, so there every item
// shows. `signature` changes when an item or its text changes, which changes the widths.
export function useLineFit(box: RefObject<HTMLElement | null>, lines: number, total: number, signature: string): number {
  const [shown, setShown] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const measure = () => setShown(measureFit(element, lines));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, lines, signature]);
  return shown === null ? total : Math.min(shown, total);
}

function measureFit(box: HTMLElement, lines: number): number {
  const children = Array.from(box.children) as HTMLElement[];
  const widths = children.filter((child) => child.hasAttribute("data-fit-item")).map((child) => child.offsetWidth);
  const more = children.find((child) => child.hasAttribute("data-fit-more"));
  const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
  return fitCount(widths, box.clientWidth, gap, lines, more === undefined ? null : more.offsetWidth);
}

// How many items, in order, fit in `lines` lines of `available` px. When some do not fit, a
// `more` item of the given width follows the last shown one; null means no such item.
export function fitCount(
  widths: readonly number[],
  available: number,
  gap: number,
  lines: number,
  more: number | null,
): number {
  if (fitsIn(widths, available, gap, lines)) return widths.length;
  for (let shown = widths.length - 1; shown > 0; shown--) {
    const row = more === null ? widths.slice(0, shown) : [...widths.slice(0, shown), more];
    if (fitsIn(row, available, gap, lines)) return shown;
  }
  return 0;
}

// The wrap of `flex-wrap: wrap`: an item that does not fit after the last one starts a line,
// and an item wider than a line takes the line alone.
function fitsIn(widths: readonly number[], available: number, gap: number, lines: number): boolean {
  let line = 0;
  let used = 0;
  for (const width of widths) {
    if (line > 0 && used + gap + width <= available) {
      used += gap + width;
      continue;
    }
    line += 1;
    used = Math.min(width, available);
    if (line > lines) return false;
  }
  return true;
}
