// The tabs of the bar in launch order and the + button after the last one (one-window spec 2.4).
// When 120 px tabs do not fit, arrows scroll the tabs and "+N" counts the tabs out of view. A
// change of the active tab scrolls it into view. A vertical strip (spec 2.12) shows the tabs as
// rows of its width in a list that scrolls. A drag moves a tab: the lifted tab follows the pointer
// over its drop place, and a strip that scrolls moves toward a pointer past its end.

import { useEffect, useRef, useState, type RefObject } from "react";
import type { ProfileBarTab } from "@antidetect/contracts";
import type { ProfileSummary } from "../api/types.ts";
import { Icon } from "../ui/icons.tsx";
import { BarTab } from "./BarTab.tsx";
import { clamp } from "./tabDrag.ts";
import { fitTabs, keepInView } from "./tabFit.ts";
import { useElementWidth } from "./useElementWidth.ts";
import { useTabDrag } from "./useTabDrag.ts";

// The + button and its gap.
const LAUNCH_BUTTON_WIDTH = 36;

export interface TabStripProps {
  tabs: readonly ProfileBarTab[];
  profiles: ReadonlyMap<string, ProfileSummary>;
  activeId: string | null;
  vertical: boolean;
  launchButton: RefObject<HTMLButtonElement | null>;
  // Opens the launch menu bubble at the + button.
  onLaunchMenu(): void;
  onSelect(tab: ProfileBarTab): void;
  onClose(tab: ProfileBarTab): void;
  // Moves a tab to a 0-based place. Settles when the bar shows the answer or the failure.
  onMove(tab: ProfileBarTab, index: number): Promise<void>;
  onHoverStart(id: string, element: HTMLElement): void;
  onHoverEnd(): void;
}

export function TabStrip(props: TabStripProps) {
  const { activeId, vertical } = props;
  const zone = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const zoneWidth = useElementWidth(zone);
  const room = zoneWidth === null ? Number.POSITIVE_INFINITY : zoneWidth - LAUNCH_BUTTON_WIDTH;
  const count = props.tabs.length;
  const fit = vertical ? { width: null, visible: count, scrolls: false } : fitTabs(count, room);
  const [first, setFirst] = useState(0);
  const start = fit.scrolls ? Math.min(first, count - fit.visible) : 0;
  const drag = useTabDrag(props.tabs, {
    vertical,
    list,
    scrollOffset: (slot) => (vertical ? (list.current?.scrollTop ?? 0) : start * slot),
    scrollStep: (direction, slot) => {
      if (vertical && list.current !== null) list.current.scrollTop += direction * slot;
      else if (fit.scrolls) setFirst(clamp(start + direction, 0, count - fit.visible));
    },
    onLift: props.onHoverEnd,
    onDrop: props.onMove,
  });
  const tabs = drag.order;
  const activeIndex = tabs.findIndex((tab) => tab.id === activeId);
  const lifted = drag.lifted;
  const dragging = lifted !== null;

  useEffect(() => {
    if (dragging) return;
    setFirst((current) => keepInView(current, activeIndex, fit.visible, tabs.length));
  }, [activeIndex, fit.visible, tabs.length, dragging]);

  const shown = tabs.slice(start, start + fit.visible);
  const outOfView = tabs.length - shown.length;
  const renderTab = (tab: ProfileBarTab, lift?: string) => (
    <BarTab
      key={tab.id}
      tab={tab}
      profile={props.profiles.get(tab.id)}
      active={tab.id === activeId}
      width={fit.width}
      lift={lift}
      onPress={drag.press}
      onSelect={props.onSelect}
      onClose={props.onClose}
      onHoverStart={dragging ? ignoreHover : props.onHoverStart}
      onHoverEnd={props.onHoverEnd}
    />
  );

  return (
    <div className="pbar-zone" ref={zone}>
      {fit.scrolls ? (
        <button
          type="button"
          className="pbar-arrow pbar-arrow-left"
          aria-label="Earlier tabs"
          disabled={start === 0}
          onClick={() => setFirst(start - 1)}
        >
          <Icon name="chevron" />
        </button>
      ) : null}
      <div className="pbar-tablist" role="tablist" aria-label="Profiles on screen" ref={list}>
        {shown.map((tab) =>
          tab.id === lifted?.id ? (
            <div key={tab.id} className="pbar-tab-place" style={{ width: fit.width ?? undefined }}>
              {renderTab(tab, `translate${vertical ? "Y" : "X"}(${lifted.offset}px)`)}
            </div>
          ) : (
            renderTab(tab)
          ),
        )}
      </div>
      {fit.scrolls ? (
        <>
          <button
            type="button"
            className="pbar-arrow pbar-arrow-right"
            aria-label="Later tabs"
            disabled={start + shown.length >= tabs.length}
            onClick={() => setFirst(start + 1)}
          >
            <Icon name="chevron" />
          </button>
          <span className="pbar-more-count" title={`${outOfView} tabs out of view`}>{`+${outOfView}`}</span>
        </>
      ) : null}
      <button
        type="button"
        ref={props.launchButton}
        className="pbar-icon-button"
        aria-label="Launch a profile"
        aria-haspopup="menu"
        onClick={props.onLaunchMenu}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

function ignoreHover() {}
