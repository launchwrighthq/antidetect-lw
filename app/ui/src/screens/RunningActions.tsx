// Stop all and Restore in the home head, before Import (stop-all-restore spec 2.5). Where the head
// has no room, both move into one More menu, so the head keeps one line (home-layout M2).

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { RestoreSet } from "@antidetect/contracts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Count } from "../ui/layout.tsx";
import { Spinner } from "../ui/Spinner.tsx";
import { ActionMenu, type MenuEntry } from "./SelectionBar.tsx";

export interface RunningActionsProps {
  // Running and launching profiles of every view (D11).
  running: number;
  restoreSet: RestoreSet | null;
  stopBusy: boolean;
  restoreBusy: boolean;
  onStopAll(): void;
  onRestore(): void;
  onDiscard(): void;
}

// The tooltips carry the help of Stop all and Restore (stop-all-restore spec 3.2).
export const STOP_ALL_HELP =
  "Stop all stops every running profile, in every group and filter. The profiles that you launched in the app become the restore set.";
export const RESTORE_HELP =
  "Restore shows after Stop all or after the app stopped with profiles running. It launches those profiles again, each visible or hidden as before, and each reopens its last tabs.";

const TOOLTIP_NAMES = 10;
// The title keeps this much room before Stop all and Restore move into More.
const TITLE_ROOM_PX = 160;

export function restoreTooltip(set: RestoreSet): string {
  const names = set.profiles.map((profile) => profile.name);
  const shown = names.slice(0, TOOLTIP_NAMES).join(", ");
  const list = names.length > TOOLTIP_NAMES ? `${shown} and ${names.length - TOOLTIP_NAMES} more` : shown;
  return `${RESTORE_HELP}\n${list}`;
}

export function RunningActions(props: RunningActionsProps) {
  const own = useRef<HTMLDivElement>(null);
  const { running, restoreSet, stopBusy, restoreBusy } = props;
  const shows = running > 0 || restoreSet !== null;
  const collapsed = useCollapse(own, shows);
  if (!shows) return null;
  const restoreCount = restoreSet?.profiles.length ?? 0;

  if (collapsed) {
    const items: MenuEntry[] = [];
    if (running > 0 && !stopBusy) items.push({ label: `Stop all ${running}`, onSelect: props.onStopAll });
    if (restoreSet !== null && !restoreBusy) items.push({ label: `Restore ${restoreCount}`, onSelect: props.onRestore });
    if (restoreSet !== null) items.push({ label: "Discard the restore set", onSelect: props.onDiscard });
    return (
      <div className="head-run" ref={own}>
        <ActionMenu label="More" size="md" items={items} />
      </div>
    );
  }

  return (
    <div className="head-run" ref={own}>
      {running > 0 ? (
        <Button disabled={stopBusy} aria-label={`Stop all ${running}`} title={STOP_ALL_HELP} onClick={props.onStopAll}>
          {stopBusy ? <Spinner /> : <Icon name="stop" />}
          Stop all
          <Count value={running} />
        </Button>
      ) : null}
      {restoreSet !== null ? (
        <span className="split-button">
          <Button
            disabled={restoreBusy}
            aria-label={`Restore ${restoreCount}`}
            title={restoreTooltip(restoreSet)}
            onClick={props.onRestore}
          >
            {restoreBusy ? <Spinner /> : <Icon name="restore" />}
            Restore
            <Count value={restoreCount} />
          </Button>
          <ActionMenu
            label={null}
            ariaLabel="Restore set actions"
            size="md"
            items={[{ label: "Discard", onSelect: props.onDiscard }]}
          />
        </span>
      ) : null}
    </div>
  );
}

function width(element: Element): number {
  return element.getBoundingClientRect().width;
}

// Measures the head after each render and on each resize. The buttons keep the width they had
// when they last showed, so the head can tell when they fit again.
function useCollapse(own: RefObject<HTMLDivElement | null>, shows: boolean): boolean {
  const [collapsed, setCollapsed] = useState(false);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const shownWidth = useRef(0);

  const measure = useCallback(() => {
    const element = own.current;
    const actions = element?.parentElement;
    const head = actions?.parentElement;
    if (!element || !actions || !head) return;
    if (!collapsedRef.current) shownWidth.current = width(element);
    const headGap = parseFloat(getComputedStyle(head).columnGap) || 0;
    const actionsGap = parseFloat(getComputedStyle(actions).columnGap) || 0;
    let used = shownWidth.current;
    for (const child of Array.from(head.children)) {
      if (child === actions) continue;
      used += (child.tagName === "H1" ? Math.min(child.scrollWidth, TITLE_ROOM_PX) : width(child)) + headGap;
    }
    for (const child of Array.from(actions.children)) {
      if (child !== element) used += width(child) + actionsGap;
    }
    setCollapsed(used > head.clientWidth);
  }, [own]);

  useLayoutEffect(measure);

  useEffect(() => {
    const head = own.current?.parentElement?.parentElement;
    if (!head || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    return () => observer.disconnect();
  }, [own, measure, shows]);

  return collapsed;
}
