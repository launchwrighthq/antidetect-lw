// The Columns button over the table actions and its menu: a checkbox item per optional column and
// Reset to default. ContextMenu opens at a pointer and has no checkbox item, so this menu is its own.

import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { COLUMNS, isShown, OPTIONAL_COLUMNS, type OptionalColumn, type TableLayout } from "./tableColumns.ts";

export interface ColumnsMenuProps {
  layout: TableLayout | null;
  onShow(column: OptionalColumn, shown: boolean): void;
  onReset(): void;
}

export function ColumnsMenu({ layout, onShow, onReset }: ColumnsMenuProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!anchorRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="menu-anchor columns-menu" ref={anchorRef}>
      <Button
        variant="quiet"
        size="sm"
        icon
        aria-label="Columns"
        title="Columns"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      >
        <Icon name="settings" />
      </Button>
      {open ? (
        <div className="menu" role="menu" aria-label="Columns">
          {OPTIONAL_COLUMNS.map((column) => {
            const shown = isShown(layout, column);
            return (
              <button
                key={column}
                type="button"
                role="menuitemcheckbox"
                className="menu-item columns-menu-item"
                aria-checked={shown}
                onClick={() => onShow(column, !shown)}
              >
                <span className="columns-menu-box">{shown ? <Icon name="check" size={12} /> : null}</span>
                {COLUMNS[column].label}
              </button>
            );
          })}
          <div className="menu-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              onReset();
              setOpen(false);
            }}
          >
            Reset to default
          </button>
        </div>
      ) : null}
    </div>
  );
}
