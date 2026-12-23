// A pointer drag that moves a bar tab along its strip. A press does nothing until the pointer moves
// past DRAG_START_PX. Then the tab list takes the pointer capture and the tab lifts. From the lift
// to the answer of the move, the strip shows its own order, and a poll changes no place. Escape or
// a pointer cancel puts the tab back and sends nothing.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { ProfileBarTab } from "@antidetect/contracts";
import { clamp, DRAG_START_PX, dropPlace, moveId, orderTabs } from "./tabDrag.ts";
import { TAB_GAP } from "./tabFit.ts";

// How often the strip scrolls one step while the pointer is past its end.
export const DRAG_SCROLL_MS = 120;

export interface TabDragOptions {
  vertical: boolean;
  list: RefObject<HTMLElement | null>;
  // How far the strip content has scrolled, in px along the strip, for a slot of `slot` px.
  scrollOffset(slot: number): number;
  // Scrolls the strip one step toward its start (-1) or its end (1).
  scrollStep(direction: -1 | 1, slot: number): void;
  onLift(): void;
  // Sends the move. Settles when the bar shows the answer or the failure.
  onDrop(tab: ProfileBarTab, index: number): Promise<void>;
}

export interface LiftedTab {
  id: string;
  // From the drop place to the lifted tab, in px along the strip.
  offset: number;
}

export interface TabDrag {
  // The tabs in the order that the strip shows.
  order: readonly ProfileBarTab[];
  lifted: LiftedTab | null;
  press(event: ReactPointerEvent<HTMLElement>, tab: ProfileBarTab): void;
}

interface Latest {
  options: TabDragOptions;
  tabs: readonly ProfileBarTab[];
  order: readonly ProfileBarTab[];
}

interface DragView extends LiftedTab {
  preview: string[];
}

// The boxes at the lift, in px of the bar view along the strip.
interface Lift {
  ids: string[];
  from: number;
  size: number;
  slot: number;
  tabStart: number;
  listStart: number;
  listEnd: number;
}

interface Press {
  tab: ProfileBarTab;
  element: HTMLElement;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  lift: Lift | null;
  preview: string[] | null;
  offset: number;
}

// The engine on X11 under GNOME (Xwayland) reports the moves of a held mouse as a pen with another
// pointer id, while the press and the release keep the mouse id. So a mouse
// press follows every move or release that is no touch and holds or lets go of the primary button.
function followsPress(press: Press, event: PointerEvent, primaryHeld: boolean): boolean {
  if (event.pointerId === press.pointerId) return true;
  return press.pointerType === "mouse" && event.pointerType !== "touch" && primaryHeld;
}

export function useTabDrag(tabs: readonly ProfileBarTab[], options: TabDragOptions): TabDrag {
  const [drag, setDrag] = useState<DragView | null>(null);
  const [pending, setPending] = useState<string[] | null>(null);
  const shownIds = drag?.preview ?? pending;
  const order = shownIds === null ? tabs : orderTabs(tabs, shownIds);
  const latest = useRef<Latest>({ options, tabs, order });
  latest.current = { options, tabs, order };
  const [controller] = useState(() => dragController(latest, setDrag, setPending));

  const draggedGone = drag !== null && !tabs.some((tab) => tab.id === drag.id);
  useEffect(() => {
    if (draggedGone) controller.putBack();
  }, [draggedGone, controller]);
  useEffect(() => controller.putBack, [controller]);

  return { order, lifted: drag === null ? null : { id: drag.id, offset: drag.offset }, press: controller.press };
}

function dragController(
  latest: RefObject<Latest>,
  setDrag: (next: DragView | null) => void,
  setPending: (next: string[] | null) => void,
) {
  let current: Press | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const along = (x: number, y: number) => (latest.current.options.vertical ? y : x);

  const place = (press: Press, lift: Lift) => {
    const moved = along(press.x - press.startX, press.y - press.startY);
    const screenLead = clamp(lift.tabStart + moved, lift.listStart, Math.max(lift.listStart, lift.listEnd - lift.size));
    const lead = screenLead - lift.listStart + latest.current.options.scrollOffset(lift.slot);
    const { index, offset } = dropPlace(lead, lift.slot, lift.ids.length);
    if (press.preview !== null && press.preview.indexOf(press.tab.id) === index && press.offset === offset) return;
    press.preview = moveId(lift.ids, lift.from, index);
    press.offset = offset;
    setDrag({ id: press.tab.id, offset, preview: press.preview });
  };

  const scrollTowardPointer = () => {
    const press = current;
    if (press?.lift == null) return;
    place(press, press.lift);
    const at = along(press.x, press.y);
    if (at < press.lift.listStart) latest.current.options.scrollStep(-1, press.lift.slot);
    else if (at > press.lift.listEnd) latest.current.options.scrollStep(1, press.lift.slot);
  };

  const lift = (press: Press): Lift | null => {
    const { options, order } = latest.current;
    const list = options.list.current;
    const ids = order.map((tab) => tab.id);
    const from = ids.indexOf(press.tab.id);
    if (list === null || from < 0) return null;
    const box = press.element.getBoundingClientRect();
    const strip = list.getBoundingClientRect();
    const size = options.vertical ? box.height : box.width;
    list.setPointerCapture(press.pointerId);
    options.onLift();
    timer = setInterval(scrollTowardPointer, DRAG_SCROLL_MS);
    return {
      ids,
      from,
      size,
      slot: size + TAB_GAP,
      tabStart: options.vertical ? box.top : box.left,
      listStart: options.vertical ? strip.top : strip.left,
      listEnd: options.vertical ? strip.bottom : strip.right,
    };
  };

  const end = () => {
    clearInterval(timer);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    current = null;
  };

  const putBack = () => {
    const press = current;
    if (press === null) return;
    const list = latest.current.options.list.current;
    if (press.lift !== null && list?.hasPointerCapture(press.pointerId)) list.releasePointerCapture(press.pointerId);
    end();
    setDrag(null);
  };

  function onMove(event: PointerEvent) {
    const press = current;
    if (press === null || !followsPress(press, event, (event.buttons & 1) === 1)) return;
    press.x = event.clientX;
    press.y = event.clientY;
    if (press.lift === null) {
      if (Math.hypot(press.x - press.startX, press.y - press.startY) <= DRAG_START_PX) return;
      press.lift = lift(press);
      if (press.lift === null) {
        end();
        return;
      }
    }
    place(press, press.lift);
  }

  // A release before the lift is a click, which the tab button handles.
  function onUp(event: PointerEvent) {
    const press = current;
    if (press === null || !followsPress(press, event, event.button === 0)) return;
    end();
    if (press.lift === null) return;
    setDrag(null);
    const preview = press.preview;
    if (preview === null || preview.indexOf(press.tab.id) === press.lift.from) return;
    const index = orderTabs(latest.current.tabs, preview).findIndex((tab) => tab.id === press.tab.id);
    if (index < 0) return;
    setPending(preview);
    void latest.current.options.onDrop(press.tab, index).finally(() => setPending(null));
  }

  function onCancel(event: PointerEvent) {
    if (current?.pointerId === event.pointerId) putBack();
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== "Escape" || current?.lift == null) return;
    event.preventDefault();
    putBack();
  }

  const press = (event: ReactPointerEvent<HTMLElement>, tab: ProfileBarTab) => {
    if (event.button !== 0 || (event.target as Element).closest(".pbar-tab-close") !== null) return;
    putBack();
    current = {
      tab,
      element: event.currentTarget,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      lift: null,
      preview: null,
      offset: 0,
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
  };

  return { press, putBack };
}
