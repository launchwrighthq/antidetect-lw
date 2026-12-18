// The profile filters beside the collapsed sidebar (sidebar-layout spec 2.4). A press outside and
// Escape close it. A group menu or a dialog that the filters open sits inside it, so a press there
// keeps it open, and Escape closes that menu or dialog first.

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

export interface FilterFlyoutProps {
  // The button that opened the flyout. A press on it toggles the flyout, so it is not outside.
  opener: RefObject<HTMLButtonElement | null>;
  onClose(): void;
  children: ReactNode;
}

export function FilterFlyout({ opener, onClose, children }: FilterFlyoutProps) {
  const box = useRef<HTMLDivElement>(null);
  const top = opener.current?.getBoundingClientRect().top ?? 0;

  useEffect(() => {
    box.current?.querySelector("button")?.focus();
  }, []);

  useEffect(() => {
    function onDown(event: MouseEvent) {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !opener.current?.contains(target)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (event.target instanceof HTMLInputElement) return;
      if (box.current?.querySelector('[role="menu"], [role="dialog"]')) return;
      onClose();
      opener.current?.focus();
    }
    document.addEventListener("mousedown", onDown);
    // The capture phase reads the open menu before its own Escape listener removes it.
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [opener, onClose]);

  return (
    <div ref={box} className="side-flyout" style={{ top, maxHeight: `calc(100vh - ${top}px - 40px)` }}>
      {children}
    </div>
  );
}
