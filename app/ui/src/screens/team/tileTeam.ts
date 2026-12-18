// What a tile shows for the team (team-sharing spec 2.3, 2.7 to 2.12, boards home-tiles.svg
// and tile-checkout.svg): the lock, sync, offline and checkout chips, the state of Launch, and
// the buttons that replace or join it. A local profile, or a core with no team, gets the empty
// model, so its tile stays as today.

import type { ProfileSummary, TeamStatusView, TileStatus } from "../../api/types.ts";
import type { Tone } from "../../ui/layout.tsx";
import { canTeam, isOwnUser, isTeamAdmin } from "./teamAccess.ts";
import { formatClock, formatDay, pendingText } from "./teamFormat.ts";

export type TeamTileAction = "takeover" | "resolve" | "checkin" | "cancel_checkout" | "checkout" | "share" | "revisions";

export interface TileChip {
  key: string;
  tone: Tone;
  text: string;
}

export interface TileButton {
  action: TeamTileAction;
  label: string;
  disabled: boolean;
  danger: boolean;
}

export interface TeamTileModel {
  // Chips that replace the status chip of an idle tile, such as "on linux-desktop, Alice, 13:40".
  lead: TileChip[];
  // Chips after the status chip, such as the team group.
  extra: TileChip[];
  // Upload or download progress from 0 to 1, or null.
  progress: number | null;
  launch: "enabled" | "disabled" | "hidden";
  buttons: TileButton[];
  menu: { action: TeamTileAction; label: string }[];
  canEdit: boolean;
  canDelete: boolean;
  // A member or viewer may not export a team profile (team-sharing spec 2.5, Q2).
  canExport: boolean;
}

const LOCAL: TeamTileModel = {
  lead: [],
  extra: [],
  progress: null,
  launch: "enabled",
  buttons: [],
  menu: [],
  canEdit: true,
  canDelete: true,
  canExport: true,
};

export function teamTileModel(profile: ProfileSummary, status: TileStatus, team: TeamStatusView): TeamTileModel {
  const view = profile.team ?? null;
  if (team.state === "off") return LOCAL;
  if (view === null) {
    const share = team.state === "online" && status === "idle";
    return { ...LOCAL, menu: share ? [{ action: "share", label: "Share to team" }] : [] };
  }

  const online = team.state === "online";
  const groupId = view.groupId;
  const lock = view.lock;
  const ownLock = isOwnUser(team, lock.userName);
  const model: TeamTileModel = {
    ...LOCAL,
    lead: [],
    extra: view.groupName ? [{ key: "group", tone: "neutral", text: view.groupName }] : [],
    buttons: [],
    menu: [],
    canEdit: online && canTeam(team, "profile.edit", { groupId }),
    canDelete: online && canTeam(team, "profile.delete", { groupId }),
    canExport: canTeam(team, "profile.export", { groupId }),
  };
  const mayLaunch = canTeam(team, "profile.launch", { groupId });
  let launchBlocked = !mayLaunch;
  const checkedOutHere = lock.kind === "checkout" && lock.state === "mine";

  if (lock.kind === "checkout" && lock.until !== null) {
    if (lock.state === "mine") {
      model.lead.push({ key: "checkout", tone: "ok", text: `checked out here until ${formatDay(lock.until)}` });
      model.buttons.push({ action: "checkin", label: "Check in", disabled: !online || status !== "idle", danger: false });
    } else {
      model.lead.push({ key: "checkout", tone: "warn", text: `checked out to ${lock.machineName ?? "another machine"} until ${formatDay(lock.until)}` });
      launchBlocked = true;
      if (isTeamAdmin(team)) {
        model.buttons.push({ action: "cancel_checkout", label: "Cancel checkout", disabled: !online, danger: true });
      }
    }
  } else if (lock.state === "other") {
    const since = lock.since ? `, ${formatClock(lock.since)}` : "";
    model.lead.push({ key: "lock", tone: "warn", text: `on ${lock.machineName ?? "another machine"}, ${lock.userName ?? "unknown user"}${since}` });
    launchBlocked = true;
    const may = online && canTeam(team, "lock.takeover", { groupId, ownLock });
    model.buttons.push({ action: "takeover", label: "Take over", disabled: !may, danger: false });
  } else if (lock.state === "stopping") {
    model.lead.push({ key: "lock", tone: "warn", text: `stopping on ${lock.machineName ?? "another machine"}` });
    launchBlocked = true;
  } else if (lock.state === "stale") {
    // Spec 2.7: after the lease expired, the next acquire wins, so Launch stays open.
    model.lead.push({ key: "lock", tone: "warn", text: `stale, last on ${lock.machineName ?? "another machine"}, ${lock.userName ?? "unknown user"}` });
    const may = online && canTeam(team, "lock.take_stale", { groupId, ownLock });
    model.buttons.push({ action: "takeover", label: "Take over", disabled: !may, danger: false });
  }

  const sync = view.sync;
  if (sync.state === "uploading" || sync.state === "downloading") {
    const percent = sync.progress === null ? "" : ` ${Math.round(sync.progress * 100)}%`;
    model.lead.push({ key: "sync", tone: "neutral", text: `${sync.state}${percent}` });
    model.progress = sync.progress;
    launchBlocked = true;
  } else if (sync.state === "upload_pending") {
    model.lead.push({ key: "sync", tone: "warn", text: "upload pending" });
  } else if (sync.state === "conflict") {
    model.lead.push({ key: "sync", tone: "danger", text: "conflict" });
    model.launch = "hidden";
    model.buttons.unshift({ action: "resolve", label: "Resolve", disabled: !online || !mayLaunch, danger: true });
  } else if (sync.state === "waiting_key") {
    model.lead.push({ key: "sync", tone: "warn", text: "waiting for key" });
    launchBlocked = true;
  } else if (sync.state === "not_on_machine") {
    model.extra.push({ key: "sync", tone: "neutral", text: "not on this machine" });
  }

  const stateChip = teamStateChip(team);
  if (stateChip !== null) {
    model.lead.push(stateChip);
    if (!checkedOutHere) launchBlocked = true;
  }

  if (model.launch !== "hidden") model.launch = launchBlocked ? "disabled" : "enabled";
  if (online && view.sync.state !== "conflict") model.menu.push({ action: "revisions", label: "Revisions" });
  if (online && lock.state === "free" && mayLaunch && status === "idle") {
    model.menu.push({ action: "checkout", label: "Check out" });
  }
  return model;
}

// The chip of a core that cannot reach the server for this profile (spec 2.3, 2.10).
function teamStateChip(team: TeamStatusView): TileChip | null {
  switch (team.state) {
    case "offline":
      return {
        key: "team",
        tone: "neutral",
        text: team.lastContactAt ? `offline since ${formatClock(team.lastContactAt)}` : "offline",
      };
    case "signed_out":
      return { key: "team", tone: "neutral", text: "signed out" };
    case "pending_approval":
      return { key: "team", tone: "warn", text: pendingText(team) };
    default:
      return null;
  }
}
