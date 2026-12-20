// The drag handle on the right edge of a table header, a window splitter as the sidebar handle
// is (SidebarResizer.tsx). A drag or a key sets the width, and a double click or Enter gives the
// default width. It sits beside the sort button, so a drag never sorts.

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { COLUMNS, pressColumnKey, type ResizableColumn } from "./tableColumns.ts";

export interface ColumnHandleProps {
  column: ResizableColumn;
  // Null while Name fills the rest of the list: the handle then reads the drawn width.
  width: number | null;
  onResize(width: number): void;
  onReset(): void;
}

export function ColumnHandle({ column, width, onResize, onReset }: ColumnHandleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<number>(COLUMNS[column].least);
  // The pointer position and the width at the start of the drag.
  const [start, setStart] = useState<{ x: number; width: number } | null>(null);
  const { label, least } = COLUMNS[column];

  function measure(): number {
    const cell = ref.current?.closest("th");
    return Math.max(least, Math.round(cell?.getBoundingClientRect().width ?? 0));
  }

  useLayoutEffect(() => {
    if (width === null) setDrawn(measure());
  });

  const current = width ?? drawn;

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    // Without this the drag selects the text of the page.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setStart({ x: event.clientX, width: width ?? measure() });
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (start !== null) onResize(Math.max(least, start.width + event.clientX - start.x));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = pressColumnKey(column, width ?? measure(), event.key);
    if (next === null) return;
    event.preventDefault();
    if (next === "default") onReset();
    else onResize(next);
  }

  return (
    <div
      ref={ref}
      className="column-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      aria-valuemin={least}
      aria-valuenow={current}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      data-dragging={start !== null || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => setStart(null)}
      onLostPointerCapture={() => setStart(null)}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
