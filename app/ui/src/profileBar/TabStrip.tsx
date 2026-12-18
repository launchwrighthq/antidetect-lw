// The tabs of the bar in launch order and the + button after the last one (one-window spec 2.4).
// When 120 px tabs do not fit, arrows scroll the tabs and "+N" counts the tabs out of view. A
// change of the active tab scrolls it into view. A vertical strip (spec 2.12) shows the tabs as
// rows of its width in a list that scrolls.

import { useEffect, useRef, useState, type RefObject } from "react";
import type { ProfileBarTab } from "@antidetect/contracts";
import type { ProfileSummary } from "../api/types.ts";
import { Icon } from "../ui/icons.tsx";
import { BarTab } from "./BarTab.tsx";
import { fitTabs, keepInView } from "./tabFit.ts";
import { useElementWidth } from "./useElementWidth.ts";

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
  onHoverStart(id: string, element: HTMLElement): void;
  onHoverEnd(): void;
}

export function TabStrip(props: TabStripProps) {
  const { tabs, activeId } = props;
  const zone = useRef<HTMLDivElement>(null);
  const zoneWidth = useElementWidth(zone);
  const room = zoneWidth === null ? Number.POSITIVE_INFINITY : zoneWidth - LAUNCH_BUTTON_WIDTH;
  const fit = props.vertical ? { width: null, visible: tabs.length, scrolls: false } : fitTabs(tabs.length, room);
  const activeIndex = tabs.findIndex((tab) => tab.id === activeId);
  const [first, setFirst] = useState(0);

  useEffect(() => {
    setFirst((current) => keepInView(current, activeIndex, fit.visible, tabs.length));
  }, [activeIndex, fit.visible, tabs.length]);

  const start = fit.scrolls ? Math.min(first, tabs.length - fit.visible) : 0;
  const shown = tabs.slice(start, start + fit.visible);
  const outOfView = tabs.length - shown.length;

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
      <div className="pbar-tablist" role="tablist" aria-label="Profiles on screen">
        {shown.map((tab) => (
          <BarTab
            key={tab.id}
            tab={tab}
            profile={props.profiles.get(tab.id)}
            active={tab.id === activeId}
            width={fit.width}
            onSelect={props.onSelect}
            onClose={props.onClose}
            onHoverStart={props.onHoverStart}
            onHoverEnd={props.onHoverEnd}
          />
        ))}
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
