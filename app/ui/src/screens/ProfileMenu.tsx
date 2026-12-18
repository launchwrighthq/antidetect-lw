// The menu of one profile: the tile menu and the table row menu (home-layout spec 2.3 and 2.4,
// V6 and G3). Move to group opens GroupMoveList beside the menu for this one profile. A team
// profile delete reaches every machine, so it asks first (team-sharing spec 2.5). The menu
// opens up when the room below the button is short (menuPlacement.ts). A visible running profile
// gets Hide first (agent-display spec 2.7).

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { GroupRecord, ProfileSummary, TeamStatusView, TileStatus } from "../api/types.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { placeMenu, scrollBounds, type MenuPlacement } from "../ui/menuPlacement.ts";
import { GroupMoveList, type MoveTarget } from "./GroupMoveList.tsx";
import { MenuItem } from "./ProfileTile.tsx";
import { TEAM_OFF } from "./team/TeamContext.tsx";
import { teamTileModel, type TeamTileAction, type TeamTileModel } from "./team/tileTeam.ts";

export interface ProfileActions {
  onLaunch(id: string): void;
  onStop(id: string): void;
  onShow(id: string): void;
  onHide(id: string): void;
  // Brings the window of a running profile to the front.
  onRaise(id: string): void;
  onEdit(id: string): void;
  onClone(id: string): void;
  onCheckProxy(id: string): void;
  // The proxies of the open tabs, on a running profile (tab-and-domain-proxy spec 2.10).
  onTabProxies(id: string): void;
  onSelfTest(id: string): void;
  onImportCookies(id: string): void;
  onExportCookies(id: string): void;
  onWarmUp(id: string): void;
  onOpenWarmup(planId: string, profileId: string): void;
  onExport(id: string): void;
  onBackUp(id: string): void;
  onBackups(id: string): void;
  // Moves a local profile to the trash with no confirm (organisation 2.6). A team profile asks.
  onDelete(id: string): void;
  onTeamAction?(id: string, action: TeamTileAction): void;
  onMove(id: string, target: MoveTarget): void;
}

// A foot button that does not fit beside Launch (T7).
export interface OverflowItem {
  key: string;
  label: string;
  danger: boolean;
  disabled: boolean;
  onSelect(): void;
}

// The foot actions of one profile: Take over, Resolve, Check in and Cancel checkout (team-sharing
// spec 2.15), then Show (hidden-display spec 2.6, R12). The tile shows them while they fit (T7). The
// table row has no foot, so its menu lists them all (V6).
export function footItems(
  id: string,
  model: TeamTileModel,
  hidden: boolean,
  actions: Pick<ProfileActions, "onShow" | "onTeamAction">,
): OverflowItem[] {
  const items: OverflowItem[] = model.buttons.map((button) => ({
    key: button.action,
    label: button.label,
    danger: button.danger,
    disabled: button.disabled,
    onSelect: () => actions.onTeamAction?.(id, button.action),
  }));
  if (hidden) items.push({ key: "show", label: "Show", danger: false, disabled: false, onSelect: () => actions.onShow(id) });
  return items;
}

export interface ProfileMenuProps {
  profile: ProfileSummary;
  status: TileStatus;
  // The team of this core; absent means no team.
  team?: TeamStatusView;
  groups: readonly GroupRecord[];
  // The group that the list shows, or null outside a group view (G2).
  currentGroupId: string | null;
  actions: ProfileActions;
  // Listed first, above Edit.
  overflow?: readonly OverflowItem[];
}

// The width of GroupMoveList's `.menu` box (min-width in kit.css) plus its gap, in px.
const SUBMENU_ROOM = 184;

export function ProfileMenu({ profile, status, team, groups, currentGroupId, actions, overflow = [] }: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const [subStyle, setSubStyle] = useState<CSSProperties>({});
  const model = teamTileModel(profile, status, team ?? TEAM_OFF);
  const id = profile.id;
  const canHide = status === "running" && profile.display === "visible";

  function close() {
    setOpen(false);
    setConfirmDelete(false);
    setMoveOpen(false);
  }

  function run(action: (id: string) => void) {
    action(id);
    close();
  }

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!anchorRef.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // The delete confirmation changes the menu height, so it measures again.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!open || !anchor || !menu) return setPlacement(null);
    setPlacement(placeMenu(anchor.getBoundingClientRect(), menu.scrollHeight, scrollBounds(anchor)));
  }, [open, confirmDelete]);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!moveOpen || !anchor || !menu) return;
    const rect = anchor.getBoundingClientRect();
    const side: CSSProperties =
      window.innerWidth - rect.right >= SUBMENU_ROOM ? { left: rect.width + 4, right: "auto" } : { right: menu.offsetWidth + 4 };
    const up = placement?.side === "up";
    setSubStyle({ ...side, ...(up ? { top: "auto", bottom: "calc(100% + 4px)" } : {}), maxHeight: placement?.maxHeight });
  }, [moveOpen, placement]);

  return (
    <div className="menu-anchor profile-menu" ref={anchorRef}>
      <Button
        variant="quiet"
        size="sm"
        icon
        aria-label={`Actions for ${profile.name}`}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name="more" />
      </Button>
      {open ? (
        <div
          className={placement?.side === "up" ? "menu menu-up" : "menu"}
          role="menu"
          ref={menuRef}
          style={placement ? { maxHeight: placement.maxHeight } : undefined}
        >
          {confirmDelete ? (
            <div className="menu-confirm">
              <span>Delete this team profile for the whole team?</span>
              <div className="actions">
                <Button size="sm" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
                <Button size="sm" variant="danger" onClick={() => run(actions.onDelete)}>
                  Delete
                </Button>
              </div>
            </div>
          ) : (
            <>
              {canHide ? <MenuItem label="Hide" onClick={() => run(actions.onHide)} /> : null}
              {overflow.map((item) => (
                <MenuItem
                  key={item.key}
                  label={item.label}
                  danger={item.danger}
                  disabled={item.disabled}
                  onClick={() => {
                    close();
                    item.onSelect();
                  }}
                />
              ))}
              {canHide || overflow.length > 0 ? <div className="menu-sep" role="separator" /> : null}
              <MenuItem label="Edit" disabled={!model.canEdit} onClick={() => run(actions.onEdit)} />
              <MenuItem label="Clone" onClick={() => run(actions.onClone)} />
              <button
                type="button"
                role="menuitem"
                className="menu-item profile-menu-move"
                aria-haspopup="menu"
                aria-expanded={moveOpen}
                onClick={() => setMoveOpen((shown) => !shown)}
              >
                <span className="menu-item-label">Move to group</span>
                <Icon name="chevron" size={12} />
              </button>
              <MenuItem label="Check proxy" onClick={() => run(actions.onCheckProxy)} />
              {status === "running" ? <MenuItem label="Tab proxies" onClick={() => run(actions.onTabProxies)} /> : null}
              <MenuItem label="Self-test" onClick={() => run(actions.onSelfTest)} />
              {model.menu.map((item) => (
                <MenuItem
                  key={item.action}
                  label={item.label}
                  onClick={() => {
                    actions.onTeamAction?.(id, item.action);
                    close();
                  }}
                />
              ))}
              <MenuItem label="Warm up" onClick={() => run(actions.onWarmUp)} />
              <div className="menu-sep" role="separator" />
              <MenuItem label="Export" disabled={!model.canExport} onClick={() => run(actions.onExport)} />
              <MenuItem label="Back up now" disabled={!model.canExport} onClick={() => run(actions.onBackUp)} />
              <MenuItem label="Backups" onClick={() => run(actions.onBackups)} />
              <MenuItem label="Import cookies" disabled={!model.canEdit} onClick={() => run(actions.onImportCookies)} />
              <MenuItem label="Export cookies" disabled={!model.canExport} onClick={() => run(actions.onExportCookies)} />
              <div className="menu-sep" role="separator" />
              {profile.team ? (
                <MenuItem label="Delete" danger disabled={!model.canDelete} onClick={() => setConfirmDelete(true)} />
              ) : (
                <MenuItem label="Move to trash" danger onClick={() => run(actions.onDelete)} />
              )}
            </>
          )}
        </div>
      ) : null}
      {open && moveOpen && !confirmDelete ? (
        <div className="menu profile-submenu" role="menu" aria-label="Move to group" style={subStyle}>
          <GroupMoveList
            groups={groups}
            currentGroupId={currentGroupId}
            showRemove={profile.groupId !== null}
            onMove={(target) => actions.onMove(id, target)}
            onDone={close}
          />
        </div>
      ) : null}
    </div>
  );
}
