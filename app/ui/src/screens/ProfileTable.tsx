// The table view of the home: one 48 px row per profile. The list owns the selection, the sort and
// the writes, so the grid and the table share them. The column widths and the column choice live
// in tableColumns.ts. Without a saved layout, table.css hides Device, then Trust, then Group on a
// narrow list.

import { profileColor } from "@antidetect/contracts";
import type { GroupRecord, ProfileSort, ProfileSummary, TeamStatusView, TileStatus } from "../api/types.ts";
import { chromeLabel } from "../app/formatDevice.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Chip } from "../ui/layout.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";
import { ProfileLocale, proxyChipText, proxyTones, StateChip } from "./profileChips.tsx";
import { ColumnHandle } from "./ColumnHandle.tsx";
import { ColumnsMenu } from "./ColumnsMenu.tsx";
import { footItems, ProfileMenu, type ProfileActions } from "./ProfileMenu.tsx";
import {
  COLUMNS,
  columnWidth,
  isShown,
  resetColumn,
  resizeColumn,
  showColumn,
  tableWidth,
  useTableLayout,
  type ResizableColumn,
  type TableLayout,
} from "./tableColumns.ts";
import { TEAM_OFF } from "./team/TeamContext.tsx";
import { teamTileModel } from "./team/tileTeam.ts";
import "./table.css";

export type TableSort = Extract<ProfileSort, "name" | "status" | "trust">;

export interface ProfileTableProps extends ProfileActions {
  // In the shown order.
  profiles: readonly ProfileSummary[];
  selectedIds: ReadonlySet<string>;
  // A selection exists.
  selecting: boolean;
  groups: readonly GroupRecord[];
  // The group that the list shows, or null outside a group view (G2).
  currentGroupId: string | null;
  sort: ProfileSort;
  onSort(sort: TableSort): void;
  onToggle(id: string, shift: boolean): void;
  // Selects every shown profile, or clears the selection when all are selected.
  onToggleAll(): void;
  // The optimistic live state the list sets on a click, by profile id.
  optimistic: Readonly<Record<string, TileStatus>>;
  // The team of this core; absent means no team.
  team?: TeamStatusView;
}

// The order of each sort in the core (profileQuery.ts sortOrder).
const SORT_ORDER: Record<TableSort, "ascending" | "descending"> = {
  name: "ascending",
  status: "ascending",
  trust: "descending",
};

// The sort of each sortable column.
const SORT_OF: Partial<Record<ResizableColumn, TableSort>> = { name: "name", state: "status", trust: "trust" };

const RESIZABLE = Object.keys(COLUMNS) as ResizableColumn[];

// What a row needs of the layout: the shown columns, and the empty column before the actions
// that takes the rest of the list once the person sets the width of Name.
interface ColumnView {
  shown(column: ResizableColumn): boolean;
  filler: boolean;
}

export function ProfileTable(props: ProfileTableProps) {
  const { profiles, selectedIds } = props;
  const [layout, setLayout] = useTableLayout();
  const allSelected = profiles.length > 0 && profiles.every((profile) => selectedIds.has(profile.id));
  const someSelected = !allSelected && profiles.some((profile) => selectedIds.has(profile.id));
  const classes = ["profile-table"];
  if (props.selecting) classes.push("profile-table-selecting");
  // A saved layout never hides a column by width: the list scrolls sideways instead.
  if (layout === null) classes.push("profile-table-narrow");
  const columns: ColumnView = {
    shown: (column) => isShown(layout, column),
    filler: layout?.widths.name !== undefined,
  };
  const shownColumns = RESIZABLE.filter(columns.shown);

  return (
    <div className="profile-table-box">
      <table
        className={classes.join(" ")}
        aria-label="Profiles"
        style={layout === null ? undefined : { minWidth: tableWidth(layout) }}
      >
        <colgroup>
          <col className="col-select" />
          {shownColumns.map((column) => (
            <col key={column} className={`col-${column}`} style={{ width: columnWidth(layout, column) ?? undefined }} />
          ))}
          {columns.filler ? <col className="col-filler" /> : null}
          <col className="col-actions" />
        </colgroup>
        <thead>
          <tr>
            <th className="col-select" scope="col">
              <input
                type="checkbox"
                className="table-check"
                aria-label="Select all shown profiles"
                checked={allSelected}
                ref={(box) => {
                  if (box) box.indeterminate = someSelected;
                }}
                onChange={props.onToggleAll}
              />
            </th>
            {shownColumns.map((column) => (
              <Head key={column} column={column} layout={layout} onLayout={setLayout} sort={props.sort} onSort={props.onSort} />
            ))}
            {columns.filler ? <th className="col-filler" aria-hidden="true" /> : null}
            <th className="col-actions" scope="col" aria-label="Actions">
              <span className="table-head-actions">
                <span className="sr-only">Actions</span>
                <ColumnsMenu
                  layout={layout}
                  onShow={(column, shown) => setLayout(showColumn(layout, column, shown))}
                  onReset={() => setLayout(null)}
                />
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {profiles.map((profile) => (
            <ProfileRow key={profile.id} profile={profile} columns={columns} {...props} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface HeadProps {
  column: ResizableColumn;
  layout: TableLayout | null;
  onLayout(layout: TableLayout): void;
  sort: ProfileSort;
  onSort(sort: TableSort): void;
}

// The label of the handle joins the content of the cell, so the cell names itself.
function Head({ column, layout, onLayout, sort, onSort }: HeadProps) {
  const label = COLUMNS[column].label;
  const value = SORT_OF[column];
  const active = value !== undefined && sort === value;
  return (
    <th className={`col-${column}`} scope="col" aria-label={label} aria-sort={active ? SORT_ORDER[value] : undefined}>
      {value === undefined ? (
        label
      ) : (
        <button
          type="button"
          className="table-sort"
          data-active={active ? "" : undefined}
          title={`Sort by ${label.toLowerCase()}`}
          onClick={() => onSort(value)}
        >
          {label}
          {active ? <Icon name="chevron" size={12} /> : null}
        </button>
      )}
      <ColumnHandle
        column={column}
        width={columnWidth(layout, column)}
        onResize={(width) => onLayout(resizeColumn(layout, column, width))}
        onReset={() => onLayout(resetColumn(layout, column))}
      />
    </th>
  );
}

function ProfileRow({ profile, columns, ...props }: ProfileTableProps & { profile: ProfileSummary; columns: ColumnView }) {
  const status = props.optimistic[profile.id] ?? profile.tileStatus;
  const active = status === "running" || status === "launching";
  const hidden = status === "running" && profile.display === "hidden";
  const model = teamTileModel(profile, status, props.team ?? TEAM_OFF);
  const selected = props.selectedIds.has(profile.id);
  const device = `${profile.device.os}, ${chromeLabel(profile.device.chromeVersion, profile.engine)}`;
  const trust = profile.trustScore === null ? "n/a" : String(profile.trustScore);

  return (
    <tr className={selected ? "profile-row profile-row-selected" : "profile-row"}>
      <td className="col-select">
        <span className="table-strip" style={{ background: profileColor(profile.id, profile.color) }} />
        <input
          type="checkbox"
          className="table-check"
          aria-label={`Select ${profile.name}`}
          checked={selected}
          onChange={(event) => {
            const native = event.nativeEvent;
            props.onToggle(profile.id, native instanceof MouseEvent && native.shiftKey);
          }}
        />
      </td>
      <td className="col-name">
        <span className="table-name">
          <ProfileAvatar id={profile.id} name={profile.name} color={profile.color} size="sm" />
          <span className="table-ellipsis" title={profile.name}>
            {profile.name}
          </span>
        </span>
      </td>
      {columns.shown("locale") ? (
        <td className="col-locale">
          <ProfileLocale profile={profile} />
        </td>
      ) : null}
      {columns.shown("group") ? (
        <td className="col-group">
          {profile.groupName !== null ? (
            <span className="table-ellipsis" title={profile.groupName}>
              {profile.groupName}
            </span>
          ) : (
            <span className="table-muted">No group</span>
          )}
        </td>
      ) : null}
      {columns.shown("state") ? (
        <td className="col-state">
          <StateChip profile={profile} status={status} onRaise={props.onRaise} />
        </td>
      ) : null}
      {columns.shown("proxy") ? (
        <td className="col-proxy">
          <Chip tone={proxyTones[profile.proxyState]}>
            {proxyChipText(profile.proxyState, profile.exitCountry, profile.proxyLatencyMs, profile.proxyNextAttemptAt ?? null)}
          </Chip>
        </td>
      ) : null}
      {columns.shown("device") ? (
        <td className="col-device">
          <span className="table-ellipsis table-quiet" title={device}>
            {device}
          </span>
        </td>
      ) : null}
      {columns.shown("trust") ? <td className="col-trust table-quiet">{trust}</td> : null}
      {columns.filler ? <td className="col-filler" aria-hidden="true" /> : null}
      <td className="col-actions">
        <span className="table-actions">
          {active ? (
            <Button size="sm" onClick={() => props.onStop(profile.id)}>
              <Icon name="stop" />
              Stop
            </Button>
          ) : model.launch === "hidden" ? null : (
            <Button
              size="sm"
              variant="primary"
              disabled={model.launch === "disabled" || profile.busyOperation !== null}
              onClick={() => props.onLaunch(profile.id)}
            >
              <Icon name="play" />
              Launch
            </Button>
          )}
          <ProfileMenu
            profile={profile}
            status={status}
            team={props.team}
            groups={props.groups}
            currentGroupId={props.currentGroupId}
            actions={props}
            overflow={footItems(profile.id, model, hidden, props)}
          />
        </span>
      </td>
    </tr>
  );
}
