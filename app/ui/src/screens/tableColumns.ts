// The column widths and the column choice of the home table, kept per viewer in localStorage
// beside the sidebar width. Null means no saved value: the default table, which table.css narrows
// by container queries. A saved layout holds only the widths the person set.

import { useCallback, useState } from "react";

export const TABLE_COLUMNS_KEY = "antidetect.tableColumns";

export type ResizableColumn = "name" | "locale" | "group" | "state" | "proxy" | "device" | "trust";
export type OptionalColumn = Exclude<ResizableColumn, "name">;

interface ColumnSpec {
  label: string;
  // In px. Null for Name, which fills the rest of the list until the person sets its width.
  width: number | null;
  least: number;
}

export const COLUMNS: Record<ResizableColumn, ColumnSpec> = {
  name: { label: "Name", width: null, least: 160 },
  locale: { label: "Locale", width: 60, least: 48 },
  group: { label: "Group", width: 100, least: 64 },
  state: { label: "State", width: 88, least: 72 },
  proxy: { label: "Proxy", width: 108, least: 80 },
  device: { label: "Device", width: 140, least: 80 },
  trust: { label: "Trust", width: 56, least: 48 },
};

export const OPTIONAL_COLUMNS: readonly OptionalColumn[] = ["locale", "group", "state", "proxy", "device", "trust"];

// The select box and the actions, which keep their width. In px.
const FIXED_WIDTH = 36 + 136;
export const KEY_STEP = 16;

export interface TableLayout {
  widths: Partial<Record<ResizableColumn, number>>;
  hidden: readonly OptionalColumn[];
}

const EMPTY_LAYOUT: TableLayout = { widths: {}, hidden: [] };

const viewerStorage = () => window.localStorage;

function clampWidth(column: ResizableColumn, width: number): number {
  return Math.round(Math.max(COLUMNS[column].least, width));
}

// The width the person set, or the default. Null while Name fills the rest.
export function columnWidth(layout: TableLayout | null, column: ResizableColumn): number | null {
  return layout?.widths[column] ?? COLUMNS[column].width;
}

export function isShown(layout: TableLayout | null, column: ResizableColumn): boolean {
  return column === "name" || !layout?.hidden.includes(column);
}

export function resizeColumn(layout: TableLayout | null, column: ResizableColumn, width: number): TableLayout {
  const base = layout ?? EMPTY_LAYOUT;
  return { ...base, widths: { ...base.widths, [column]: clampWidth(column, width) } };
}

export function resetColumn(layout: TableLayout | null, column: ResizableColumn): TableLayout {
  const widths = { ...(layout ?? EMPTY_LAYOUT).widths };
  delete widths[column];
  return { hidden: layout?.hidden ?? [], widths };
}

export function showColumn(layout: TableLayout | null, column: OptionalColumn, shown: boolean): TableLayout {
  const base = layout ?? EMPTY_LAYOUT;
  const others = base.hidden.filter((hidden) => hidden !== column);
  return { ...base, hidden: shown ? others : [...others, column] };
}

// The keys of the ARIA window splitter on a column of width `current`. "default" gives the
// default width, and null is a key that the handle does not use.
export function pressColumnKey(column: ResizableColumn, current: number, key: string): number | "default" | null {
  switch (key) {
    case "ArrowLeft":
      return clampWidth(column, current - KEY_STEP);
    case "ArrowRight":
      return clampWidth(column, current + KEY_STEP);
    case "Home":
      return COLUMNS[column].least;
    case "Enter":
      return "default";
    default:
      return null;
  }
}

// The least width of a saved table: every shown column at its width, and Name at its least width
// while it fills the rest. A wider table than the list scrolls sideways.
export function tableWidth(layout: TableLayout): number {
  const resizable = (Object.keys(COLUMNS) as ResizableColumn[]).filter((column) => isShown(layout, column));
  return resizable.reduce((sum, column) => sum + (columnWidth(layout, column) ?? COLUMNS[column].least), FIXED_WIDTH);
}

// A value that is not an object with a widths object and a hidden array is damaged and reads as
// no saved value. A bad entry inside a sound value drops alone.
export function parseTableLayout(text: string | null): TableLayout | null {
  if (text === null) return null;
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof saved !== "object" || saved === null) return null;
  const { widths, hidden } = saved as Partial<Record<keyof TableLayout, unknown>>;
  if (typeof widths !== "object" || widths === null || Array.isArray(widths) || !Array.isArray(hidden)) return null;
  const read: Partial<Record<ResizableColumn, number>> = {};
  for (const column of Object.keys(COLUMNS) as ResizableColumn[]) {
    const width = (widths as Record<string, unknown>)[column];
    if (typeof width === "number" && Number.isFinite(width)) read[column] = clampWidth(column, width);
  }
  const known = OPTIONAL_COLUMNS.filter((column) => hidden.includes(column));
  return { widths: read, hidden: known };
}

// Storage can be absent or throw, as for the sidebar width (sidebarLayout.ts): the layout is a
// per-viewer convenience, so the default table shows then.
export function loadTableLayout(storage: () => Storage = viewerStorage): TableLayout | null {
  try {
    return parseTableLayout(storage().getItem(TABLE_COLUMNS_KEY));
  } catch {
    return null;
  }
}

// Null removes the saved value.
export function saveTableLayout(layout: TableLayout | null, storage: () => Storage = viewerStorage): boolean {
  try {
    if (layout === null) storage().removeItem(TABLE_COLUMNS_KEY);
    else storage().setItem(TABLE_COLUMNS_KEY, JSON.stringify(layout));
    return true;
  } catch {
    return false;
  }
}

export function useTableLayout(): [TableLayout | null, (layout: TableLayout | null) => void] {
  const [layout, setLayout] = useState<TableLayout | null>(() => loadTableLayout());
  const change = useCallback((next: TableLayout | null) => {
    setLayout(next);
    saveTableLayout(next);
  }, []);
  return [layout, change];
}
