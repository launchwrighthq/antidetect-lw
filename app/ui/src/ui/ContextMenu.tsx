// A menu at the pointer, opened by a right click. A press outside, Escape, a scroll or a choice
// closes it. The menu moves left or up when it would leave the window.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

// The room kept between the menu and the window edge, in px.
const EDGE_MARGIN = 8;

export interface MenuPoint {
  x: number;
  y: number;
}

export interface ContextMenuItem {
  label: string;
  danger?: boolean;
  onSelect(): void;
}

export interface ContextMenuProps {
  label: string;
  at: MenuPoint;
  items: readonly ContextMenuItem[];
  onClose(): void;
}

export function ContextMenu({ label, at, items, onClose }: ContextMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [point, setPoint] = useState(at);

  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect();
    if (!box) return;
    setPoint({
      x: Math.max(EDGE_MARGIN, Math.min(at.x, window.innerWidth - box.width - EDGE_MARGIN)),
      y: Math.max(EDGE_MARGIN, Math.min(at.y, window.innerHeight - box.height - EDGE_MARGIN)),
    });
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [at]);

  useEffect(() => {
    function onDown(event: MouseEvent) {
      if (!menu.current?.contains(event.target as Node)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={menu}
      className="menu menu-context"
      role="menu"
      aria-label={label}
      style={{ left: point.x, top: point.y }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={item.danger ? "menu-item menu-item-danger" : "menu-item"}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
