// The Activity place, shown only in a team (team-sharing spec 2.11, R304, board activity.svg).
// The core filters the log by user, machine, action and a date range and decrypts the profile
// names; the search field of the profile list narrows the rows by profile name. An event sent
// more than 120 s after it happened shows both times. Owners and admins get the filtered CSV.

import { useEffect, useMemo, useRef, useState } from "react";
import { ACTIVITY_ACTIONS } from "@antidetect/contracts";
import type { ActivityEventView, ActivityPage } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Banner, Chip, Empty } from "../ui/layout.tsx";
import { activityDetail, activityUser } from "./team/activityFormat.ts";
import {
  activityQuery,
  machineOptions,
  NO_FILTERS,
  userOptions,
  type ActivityFilters,
  type FilterOption,
} from "./team/activityFilters.ts";
import { isTeamAdmin } from "./team/teamAccess.ts";
import { useTeam } from "./team/TeamContext.tsx";
import { formatClock, formatDateTime, sentLate } from "./team/teamFormat.ts";

const ACTION_OPTIONS: FilterOption[] = ACTIVITY_ACTIONS.map((action) => ({ value: action, label: action }));
const NO_DIRECTORY: { members: FilterOption[]; machines: FilterOption[] } = { members: [], machines: [] };

export function Activity() {
  const client = useCoreClient();
  const { status } = useTeam();
  const [filters, setFilters] = useState<ActivityFilters>(NO_FILTERS);
  const userLabels = useRef(new Map<string, string>());
  const machineLabels = useRef(new Map<string, string>());
  // The search narrows the loaded rows, so only the core filters key the query.
  const { user, machine, action, from, to } = filters;
  const query = useMemo(() => activityQuery({ ...NO_FILTERS, user, machine, action, from, to }), [user, machine, action, from, to]);
  const first = useAsync<ActivityPage>(() => client.listActivity(query), [client, query]);
  const [more, setMore] = useState<ActivityPage | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);

  const events = useMemo(() => {
    if (first.state.status !== "ready") return [];
    return [...first.state.data.events, ...(more?.events ?? [])];
  }, [first.state, more]);
  const cursor = more?.cursor ?? (first.state.status === "ready" ? first.state.data.cursor : null);

  useEffect(() => setMore(null), [query]);
  // The selects offer each member and machine the core lists, each user and machine of the
  // loaded events, and the chosen one. Only an admin reads the member list.
  const admin = isTeamAdmin(status);
  const directory = useAsync(
    async () => ({
      members: admin ? (await client.listTeamMembers()).map((member) => ({ value: member.id, label: member.email })) : [],
      machines: (await client.listTeamMachines()).map((machine) => ({ value: machine.id, label: machine.name })),
    }),
    [client, admin],
  );
  const known = directory.state.status === "ready" ? directory.state.data : NO_DIRECTORY;
  const users = userOptions(events, filters.user, userLabels.current, known.members);
  const machines = machineOptions(events, filters.machine, machineLabels.current, known.machines);

  async function loadMore() {
    if (cursor === null) return;
    setMoreError(null);
    try {
      const page = await client.listActivity({ ...query, cursor });
      setMore({ events: [...(more?.events ?? []), ...page.events], cursor: page.cursor });
    } catch (caught) {
      setMoreError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  const search = filters.search.trim().toLowerCase();
  const rows = search.length === 0
    ? events
    : events.filter((event) => (event.profileName ?? "").toLowerCase().includes(search));
  const set = (part: Partial<ActivityFilters>) => setFilters({ ...filters, ...part });

  return (
    <div className="page activity">
      <header className="page-head">
        <div className="page-head-lead">
          <div className="page-head-text activity-title">
            <h1>Activity</h1>
            <span className="list-count">{rows.length} events</span>
          </div>
        </div>
        {admin ? (
          <div className="actions">
            <a className="btn btn-quiet" href={client.activityCsvUrl(query)} download="activity.csv">
              <Icon name="download" />
              Download CSV
            </a>
          </div>
        ) : null}
      </header>
      <div className="list-toolbar activity-toolbar">
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Search profiles"
            aria-label="Search profiles"
            value={filters.search}
            onChange={(event) => set({ search: event.target.value })}
          />
        </label>
        <FilterSelect label="User" all="All users" value={filters.user} options={users} onChange={(user) => set({ user })} />
        <FilterSelect
          label="Machine"
          all="All machines"
          value={filters.machine}
          options={machines}
          onChange={(machine) => set({ machine })}
        />
        <FilterSelect
          label="Action"
          all="All actions"
          value={filters.action}
          options={ACTION_OPTIONS}
          onChange={(action) => set({ action })}
        />
        <label className="filter">
          <span>From</span>
          <input type="date" aria-label="From" value={filters.from} onChange={(event) => set({ from: event.target.value })} />
        </label>
        <label className="filter">
          <span>To</span>
          <input type="date" aria-label="To" value={filters.to} onChange={(event) => set({ to: event.target.value })} />
        </label>
      </div>
      {first.state.status === "loading" ? <div className="screen-status">Loading the activity log</div> : null}
      {first.state.status === "error" ? (
        <Banner tone="danger">Could not read the activity log: {first.state.error.message}</Banner>
      ) : null}
      {first.state.status === "ready" && rows.length === 0 ? <Empty title="No event matches the filter." /> : null}
      {rows.length > 0 ? <ActivityTable rows={rows} users={userLabels.current} /> : null}
      {moreError ? <Banner tone="danger">{moreError}</Banner> : null}
      {cursor !== null && first.state.status === "ready" ? (
        <div className="actions activity-more">
          <Button onClick={loadMore}>Load more</Button>
        </div>
      ) : null}
    </div>
  );
}

interface FilterSelectProps {
  label: string;
  all: string;
  value: string;
  options: readonly FilterOption[];
  onChange(value: string): void;
}

function FilterSelect({ label, all, value, options, onChange }: FilterSelectProps) {
  return (
    <label className="filter">
      <span>{label}</span>
      <select aria-label={`Filter by ${label.toLowerCase()}`} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function ActivityTable({ rows, users }: { rows: ActivityEventView[]; users: ReadonlyMap<string, string> }) {
  return (
    <div className="table-wrap">
      <table className="table activity-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>User</th>
            <th>Machine</th>
            <th>Action</th>
            <th>Profile</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((event) => (
            <tr key={event.id}>
              <td>{formatDateTime(event.at)}</td>
              <td>{activityUser(event)}</td>
              <td>{event.machineName ?? ""}</td>
              <td>{event.action}</td>
              <td>{event.profileName ?? ""}</td>
              <td className="activity-detail">
                {activityDetail(event, users)}
                {event.receivedAt && sentLate(event.at, event.receivedAt) ? (
                  <>
                    {" "}
                    <Chip tone="warn">sent {formatClock(event.receivedAt)}</Chip>
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
