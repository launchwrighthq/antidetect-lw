// The selection bar of the home grid (bulk-actions spec 2.8). It replaces the search and filter
// row while a selection exists. Each action starts one batch through `startBatch` with the
// action names of 2.2 and hands the batch to the list, with the undo plan of a move (home-layout
// G4). Actions that do not fit move into More (M3). The Tags menu and the trash wording show when AppSettings carries `trashRetentionDays`, the
// setting of profile-organisation (D15, D16).

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AppSettings, BatchDto, GroupRecord, ProfileSummary, StartBatchRequest, TagRef } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { GroupMoveList, moveUndoPlan, type MoveTarget, type MoveUndo } from "./GroupMoveList.tsx";
import { MenuItem } from "./ProfileTile.tsx";
import { TagMenu, TagMenuList, type TagChange } from "./TagMenu.tsx";
import { WarmupSelectionButton } from "./WarmupSelectionButton.tsx";

export function hasOrganisation(settings: AppSettings): boolean {
  return "trashRetentionDays" in settings;
}

export interface SelectionBarProps {
  // The selected profiles in the shown order.
  selected: ProfileSummary[];
  shownCount: number;
  groups: GroupRecord[];
  // The group that the list shows, or null outside a group view (G2).
  currentGroupId?: string | null;
  // The tags of the Tags menu; the list passes the tags it read.
  tags?: readonly TagRef[];
  onSelectAll(): void;
  onClear(): void;
  onAssignProxy(): void;
  // Opens the warm-up dialog with the selected ids in the shown order (warm-up spec 2.11, R10).
  onWarmUp(ids: string[]): void;
  // A move also passes the groups the profiles had before it (G4).
  onStarted(batch: BatchDto, undo?: MoveUndo): void;
  onError(message: string): void;
  // The "1 batch running" chip of a closed progress panel.
  trailing?: ReactNode;
}

export function SelectionBar(props: SelectionBarProps) {
  const client = useCoreClient();
  const settings = useAsync(() => client.getSettings(), [client]);
  const organisation = settings.state.status === "ready" && hasOrganisation(settings.state.data);
  const [confirming, setConfirming] = useState(false);
  const { onClear } = props;
  const bar = useRef<HTMLDivElement>(null);
  // The actions the bar can show, in bar order.
  const available = BAR_ORDER.filter((action) => organisation || action !== "tags");
  const moved = useOverflow(bar, available);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // An open dialog takes this Escape for itself.
      if (document.querySelector('[aria-modal="true"]')) return;
      onClear();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClear]);

  function start(action: StartBatchRequest["action"], params?: Record<string, unknown>, undo?: MoveUndo) {
    const request: StartBatchRequest = { action, profileIds: props.selected.map((profile) => profile.id) };
    if (params) request.params = params;
    client.startBatch(request).then(
      (batch) => (undo ? props.onStarted(batch, undo) : props.onStarted(batch)),
      (error: unknown) => props.onError(error instanceof Error ? error.message : String(error)),
    );
  }

  const selectedIds = props.selected.map((profile) => profile.id);
  const move = (target: MoveTarget) => start("move", { ...target }, moveUndoPlan(props.selected));
  const changeTags = (change: TagChange) => start("tags", { ...change });
  const moveList = (close: () => void) => (
    <GroupMoveList
      groups={props.groups}
      currentGroupId={props.currentGroupId ?? null}
      showRemove={props.selected.some((profile) => profile.groupId !== null)}
      onMove={move}
      onDone={close}
    />
  );
  const tagList = (close: () => void) => (
    <TagMenuList tags={props.tags ?? []} selected={props.selected} onChange={changeTags} onDone={close} />
  );
  const shows = (action: OverflowAction) => available.includes(action) && !moved.includes(action);
  const movedEntries: Record<OverflowAction, MoreEntry> = {
    proxy: { label: "Proxy", onSelect: props.onAssignProxy },
    move: { label: "Move to group", panel: moveList },
    tags: { label: "Tags", panel: tagList },
    warmUp: { label: "Warm up", onSelect: () => props.onWarmUp(selectedIds) },
  };

  const count = props.selected.length;
  return (
    <>
      <div className="selection-bar" role="toolbar" aria-label="Selection actions" ref={bar}>
        <span className="selection-count">{count} selected</span>
        <Button size="sm" variant="quiet" onClick={props.onSelectAll}>
          Select all {props.shownCount}
        </Button>
        <Button size="sm" variant="quiet" onClick={props.onClear}>
          Clear
        </Button>
        <span className="selection-gap" />
        <ActionMenu
          label={
            <>
              <Icon name="play" />
              Launch
            </>
          }
          variant="primary"
          items={[
            { label: "Visible", onSelect: () => start("launch", { display: "visible" }) },
            { label: "Hidden", onSelect: () => start("launch", { display: "hidden" }) },
          ]}
        />
        <Button size="sm" onClick={() => start("stop")}>
          <Icon name="stop" />
          Stop
        </Button>
        {shows("proxy") ? (
          <div className="selection-slot" data-overflow="proxy">
            <Button size="sm" onClick={props.onAssignProxy}>
              Proxy
            </Button>
          </div>
        ) : null}
        {shows("move") ? (
          <div className="selection-slot" data-overflow="move">
            <ActionMenu label="Move to group" items={[]} footer={moveList} />
          </div>
        ) : null}
        {shows("tags") ? (
          <div className="selection-slot" data-overflow="tags">
            <TagMenu tags={props.tags ?? []} selected={props.selected} onChange={changeTags} />
          </div>
        ) : null}
        {shows("warmUp") ? (
          <div className="selection-slot" data-overflow="warmUp">
            <WarmupSelectionButton selectedIds={selectedIds} onOpen={props.onWarmUp} />
          </div>
        ) : null}
        <MoreMenu
          moved={available.filter((action) => moved.includes(action)).map((action) => movedEntries[action])}
          items={[
            { label: "Clone", onSelect: () => start("clone") },
            { label: "Self-test", onSelect: () => start("selfTest") },
            { label: "Delete", danger: true, onSelect: () => setConfirming(true) },
          ]}
        />
        {props.trailing}
      </div>
      {confirming ? (
        <DeleteConfirm
          names={props.selected.map((profile) => profile.name)}
          trash={organisation}
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            start("delete");
          }}
        />
      ) : null}
    </>
  );
}

export type OverflowAction = "proxy" | "move" | "tags" | "warmUp";

const BAR_ORDER: readonly OverflowAction[] = ["proxy", "move", "tags", "warmUp"];

// M3: the order in which actions leave the bar for More.
export const OVERFLOW_ORDER: readonly OverflowAction[] = ["warmUp", "tags", "proxy", "move"];

// The actions that move into More so that the rest fit in `room` px. `widths` holds each action
// the bar can show, with its gap.
export function overflowActions(room: number, widths: ReadonlyMap<OverflowAction, number>): OverflowAction[] {
  let need = 0;
  for (const width of widths.values()) need += width;
  const moved: OverflowAction[] = [];
  for (const action of OVERFLOW_ORDER) {
    if (need <= room) break;
    const width = widths.get(action);
    if (width === undefined) continue;
    moved.push(action);
    need -= width;
  }
  return moved;
}

// Measures the bar after each render and on each resize. A moved action keeps the width it had
// when it last showed, so the bar can tell when it fits again.
function useOverflow(bar: RefObject<HTMLDivElement | null>, available: readonly OverflowAction[]): OverflowAction[] {
  const [moved, setMoved] = useState<OverflowAction[]>([]);
  const widths = useRef(new Map<OverflowAction, number>());
  const availableRef = useRef(available);
  availableRef.current = available;

  const measure = useCallback(() => {
    const element = bar.current;
    if (!element) return;
    const style = getComputedStyle(element);
    const gap = parseFloat(style.columnGap) || 0;
    let fixed = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) || 0;
    for (const child of Array.from(element.children) as HTMLElement[]) {
      if (child.classList.contains("selection-gap")) continue;
      const width = child.getBoundingClientRect().width + gap;
      const action = child.dataset.overflow as OverflowAction | undefined;
      if (action) widths.current.set(action, width);
      else fixed += width;
    }
    const known = new Map<OverflowAction, number>();
    for (const action of availableRef.current) {
      const width = widths.current.get(action);
      if (width !== undefined) known.set(action, width);
    }
    const next = overflowActions(element.clientWidth - fixed, known);
    setMoved((prev) => (prev.length === next.length && prev.every((action, i) => action === next[i]) ? prev : next));
  }, [bar]);

  useLayoutEffect(measure);

  useEffect(() => {
    const element = bar.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [bar, measure]);

  return moved;
}

interface MoreEntry {
  label: string;
  danger?: boolean;
  onSelect?(): void;
  // A submenu that replaces the menu content, such as the group list.
  panel?(close: () => void): ReactNode;
}

// More lists the actions that left the bar, a line, then its own items. A moved menu action
// opens its list in place of the More items.
function MoreMenu({ moved, items }: { moved: MoreEntry[]; items: MoreEntry[] }) {
  const [panelLabel, setPanelLabel] = useState<string | null>(null);
  const open = moved.find((item) => item.label === panelLabel)?.panel;

  function entry(item: MoreEntry, close: () => void) {
    return (
      <MenuItem
        key={item.label}
        label={item.label}
        danger={item.danger}
        onClick={() => {
          if (item.panel) return setPanelLabel(item.label);
          close();
          item.onSelect?.();
        }}
      />
    );
  }

  return (
    <ActionMenu
      label="More"
      align="end"
      items={[]}
      onClosed={() => setPanelLabel(null)}
      footer={(close) =>
        open ? (
          open(close)
        ) : (
          <>
            {moved.map((item) => entry(item, close))}
            {moved.length > 0 ? <hr className="menu-line" /> : null}
            {items.map((item) => entry(item, close))}
          </>
        )
      }
    />
  );
}

export interface MenuEntry {
  label: string;
  danger?: boolean;
  onSelect(): void;
}

export interface ActionMenuProps {
  label: ReactNode;
  // The accessible name when the label is an icon only.
  ariaLabel?: string;
  variant?: "primary" | "secondary" | "quiet";
  size?: "sm" | "md";
  // The menu edge that lines up with the button. "end" opens to the left, for a button at the
  // right edge.
  align?: "start" | "end";
  items: MenuEntry[];
  footer?(close: () => void): ReactNode;
  onClosed?(): void;
}

// A button that opens the `.menu` markup of ProfileTile. A click outside or Escape closes it,
// and that Escape does not reach the selection bar.
export function ActionMenu({ label, ariaLabel, variant, size = "sm", align = "start", items, footer, onClosed }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;
  const close = useCallback(() => {
    setOpen(false);
    closedRef.current?.();
  }, []);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!anchor.current?.contains(event.target as Node)) close();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, close]);

  return (
    <div className="menu-anchor" ref={anchor}>
      <Button
        size={size}
        variant={variant}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {label}
        <Icon name="chevron" />
      </Button>
      {open ? (
        <div className={align === "start" ? "menu menu-start" : "menu"} role="menu">
          {items.map((item) => (
            <MenuItem
              key={item.label}
              label={item.label}
              danger={item.danger}
              onClick={() => {
                close();
                item.onSelect();
              }}
            />
          ))}
          {footer?.(close)}
        </div>
      ) : null}
    </div>
  );
}
