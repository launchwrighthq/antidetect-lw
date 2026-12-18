// The sidebar, the one navigation of the app (spec section 2.6). It carries the product name,
// the Profiles section with its filters nested under it, then Devices, Proxy, Extensions,
// Solvers, Sync and Activity, and Settings at the foot. The active section carries aria-current="page".
// Activity shows only in a team (team-sharing spec 2.15). The user drags its right edge to set the
// width, or collapses it to a rail of icons, where the filters open in a flyout (sidebar-layout spec).

import { useCallback, useRef, useState } from "react";
import appIcon from "../brand/app-icon.png";
import { Button } from "../ui/Button.tsx";
import { Icon, type IconName } from "../ui/icons.tsx";
import type { HomeQuery } from "../screens/profileFilter.ts";
import type { MainView } from "./App.tsx";
import { FilterFlyout } from "./FilterFlyout.tsx";
import { ProfileFilters } from "./ProfileFilters.tsx";
import { RAIL_WIDTH, useSidebarLayout } from "./sidebarLayout.ts";
import { SidebarResizer } from "./SidebarResizer.tsx";
import type { ProfilesNav } from "./useProfilesNav.ts";
import "./sidebar.css";

export interface SidebarProps {
  view: MainView;
  inTeam: boolean;
  nav: ProfilesNav;
  // The home shows a fixed set of profiles or the editor, so no filter is the active one.
  pinned: boolean;
  onNavigate(view: MainView): void;
  onFilter(query: HomeQuery): void;
  onTrash(): void;
}

interface Place {
  view: MainView;
  label: string;
  icon: IconName;
}

const PLACES: Place[] = [
  { view: "devices", label: "Devices", icon: "laptop" },
  { view: "proxy", label: "Proxy", icon: "code" },
  { view: "extensions", label: "Extensions", icon: "puzzle" },
  { view: "solvers", label: "Solvers", icon: "check" },
  { view: "sync", label: "Sync", icon: "sync" },
  { view: "activity", label: "Activity", icon: "history" },
];

export function Sidebar({ view, inTeam, nav, pinned, onNavigate, onFilter, onTrash }: SidebarProps) {
  const [layout, setLayout] = useSidebarLayout();
  const { collapsed } = layout;
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const flyoutButton = useRef<HTMLButtonElement>(null);
  const closeFlyout = useCallback(() => setFlyoutOpen(false), []);
  if (flyoutOpen && !collapsed) setFlyoutOpen(false);

  const places = inTeam ? PLACES : PLACES.filter((place) => place.view !== "activity");
  const item = (place: Place) => (
    <PlaceItem
      key={place.view}
      place={place}
      active={view === place.view}
      collapsed={collapsed}
      onNavigate={onNavigate}
    />
  );

  const homeView = view === "profiles" ? nav.homeView : null;
  const filters = (
    <ProfileFilters
      query={nav.query}
      lookups={nav.lookups}
      homeView={homeView}
      pinned={pinned}
      onFilter={(query) => {
        // A tag click keeps the flyout open, because tags add up.
        if (query.tags === nav.query.tags) closeFlyout();
        onFilter(query);
      }}
      onTrash={() => {
        closeFlyout();
        onTrash();
      }}
      onCreateGroup={nav.createGroup}
      onSetDefault={nav.setGroupDefault}
      onRenameGroup={nav.renameGroup}
      onDeleteGroup={nav.deleteGroup}
    />
  );
  const { running, groupId, tags } = nav.query;
  const filtered =
    !pinned &&
    (homeView === "trash" || (homeView === "profiles" && (running || groupId !== null || tags.length > 0)));

  return (
    <aside
      className="sidebar"
      data-collapsed={collapsed || undefined}
      style={{ width: collapsed ? RAIL_WIDTH : layout.width }}
    >
      <div className="sidebar-brand">
        <img className="brand-mark" src={appIcon} alt="" />
        {collapsed ? null : <span className="brand-name">Antidetect LW</span>}
        <Button
          size="sm"
          variant="quiet"
          icon
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          onClick={() => setLayout({ ...layout, collapsed: !collapsed })}
        >
          <Icon name="sidebar" />
        </Button>
      </div>
      <nav className="sidebar-nav" aria-label="Main">
        {item({ view: "profiles", label: "Profiles", icon: "user" })}
        {collapsed ? (
          <button
            ref={flyoutButton}
            type="button"
            className="place"
            aria-label="Groups and filters"
            title="Groups and filters"
            aria-expanded={flyoutOpen}
            aria-current={filtered ? "true" : undefined}
            onClick={() => setFlyoutOpen(!flyoutOpen)}
          >
            <Icon name="folder" />
          </button>
        ) : (
          filters
        )}
        {places.map(item)}
        <div className="sidebar-foot">{item({ view: "settings", label: "Settings", icon: "settings" })}</div>
      </nav>
      {flyoutOpen ? (
        <FilterFlyout opener={flyoutButton} onClose={closeFlyout}>
          {filters}
        </FilterFlyout>
      ) : null}
      <SidebarResizer layout={layout} onChange={setLayout} />
    </aside>
  );
}

interface PlaceItemProps {
  place: Place;
  active: boolean;
  collapsed: boolean;
  onNavigate(view: MainView): void;
}

function PlaceItem({ place, active, collapsed, onNavigate }: PlaceItemProps) {
  return (
    <button
      type="button"
      className="place"
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? place.label : undefined}
      title={collapsed ? place.label : undefined}
      onClick={() => onNavigate(place.view)}
    >
      <Icon name={place.icon} />
      {collapsed ? null : place.label}
    </button>
  );
}
