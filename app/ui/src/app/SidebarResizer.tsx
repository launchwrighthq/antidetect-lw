// The drag handle on the right edge of the sidebar (sidebar-layout spec 2.3). A drag sets the
// width, a drag far to the left collapses the sidebar, and a double click restores the default.

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { DEFAULT_LAYOUT, dragTo, MAX_WIDTH, pressKey, RAIL_WIDTH, type SidebarLayout } from "./sidebarLayout.ts";

export interface SidebarResizerProps {
  layout: SidebarLayout;
  onChange(layout: SidebarLayout): void;
}

export function SidebarResizer({ layout, onChange }: SidebarResizerProps) {
  // The layout at the start of the drag. A collapse returns to its width, not to the last one dragged.
  const [start, setStart] = useState<SidebarLayout | null>(null);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    // Without this the drag selects the text of the page.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setStart(layout);
  }

  // The sidebar starts at the left edge of the window, so the pointer position is the width.
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (start !== null) onChange(dragTo(start, event.clientX));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = pressKey(layout, event.key);
    if (next === null) return;
    event.preventDefault();
    onChange(next);
  }

  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width"
      aria-valuemin={RAIL_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={layout.collapsed ? RAIL_WIDTH : layout.width}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-dragging={start !== null || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => setStart(null)}
      onLostPointerCapture={() => setStart(null)}
      onDoubleClick={() => onChange(DEFAULT_LAYOUT)}
      onKeyDown={onKeyDown}
    />
  );
}
