// The table view of the home: one 48 px row per profile in the fixed columns of home-layout spec
// 2.3 (V3 to V6). The list owns the selection, the sort and the writes, so the grid and the table
// share them. table.css hides Device, then Trust, on a narrow list.

import { profileColor } from "@antidetect/contracts";
import type { GroupRecord, ProfileSort, ProfileSummary, TeamStatusView, TileStatus } from "../api/types.ts";
import { chromeLabel } from "../app/formatDevice.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Chip } from "../ui/layout.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";
import { ProfileLocale, proxyChipText, proxyTones, StateChip } from "./profileChips.tsx";
import { footItems, ProfileMenu, type ProfileActions } from "./ProfileMenu.tsx";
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

export function ProfileTable(props: ProfileTableProps) {
  const { profiles, selectedIds } = props;
  const allSelected = profiles.length > 0 && profiles.every((profile) => selectedIds.has(profile.id));
  const someSelected = !allSelected && profiles.some((profile) => selectedIds.has(profile.id));
  const classes = ["profile-table"];
  if (props.selecting) classes.push("profile-table-selecting");

  return (
    <div className="profile-table-box">
      <table className={classes.join(" ")} aria-label="Profiles">
        <colgroup>
          <col className="col-select" />
          <col className="col-name" />
          <col className="col-locale" />
          <col className="col-group" />
          <col className="col-state" />
          <col className="col-proxy" />
          <col className="col-device" />
          <col className="col-trust" />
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
            <SortHead label="Name" value="name" className="col-name" {...props} />
            <th className="col-locale" scope="col">Locale</th>
            <th className="col-group" scope="col">Group</th>
            <SortHead label="State" value="status" className="col-state" {...props} />
            <th className="col-proxy" scope="col">Proxy</th>
            <th className="col-device" scope="col">Device</th>
            <SortHead label="Trust" value="trust" className="col-trust" {...props} />
            <th className="col-actions" scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {profiles.map((profile) => (
            <ProfileRow key={profile.id} profile={profile} {...props} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface SortHeadProps {
  label: string;
  value: TableSort;
  className: string;
  sort: ProfileSort;
  onSort(sort: TableSort): void;
}

function SortHead({ label, value, className, sort, onSort }: SortHeadProps) {
  const active = sort === value;
  return (
    <th className={className} scope="col" aria-sort={active ? SORT_ORDER[value] : undefined}>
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
    </th>
  );
}

function ProfileRow({ profile, ...props }: ProfileTableProps & { profile: ProfileSummary }) {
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
      <td className="col-locale">
        <ProfileLocale profile={profile} />
      </td>
      <td className="col-group">
        {profile.groupName !== null ? (
          <span className="table-ellipsis" title={profile.groupName}>
            {profile.groupName}
          </span>
        ) : (
          <span className="table-muted">No group</span>
        )}
      </td>
      <td className="col-state">
        <StateChip profile={profile} status={status} onRaise={props.onRaise} />
      </td>
      <td className="col-proxy">
        <Chip tone={proxyTones[profile.proxyState]}>
          {proxyChipText(profile.proxyState, profile.exitCountry, profile.proxyLatencyMs, profile.proxyNextAttemptAt ?? null)}
        </Chip>
      </td>
      <td className="col-device">
        <span className="table-ellipsis table-quiet" title={device}>
          {device}
        </span>
      </td>
      <td className="col-trust table-quiet">{trust}</td>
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
