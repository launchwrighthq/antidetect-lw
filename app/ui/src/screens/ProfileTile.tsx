// One profile tile on the home grid, 184 px high at every width (home-layout spec 2.5, T1 to
// T7). Head: the avatar, which the select box replaces on hover, focus and during a selection,
// the name and the device line on one line each, the locale slot and the notes icon. Middle:
// two lines of chips in the order of T5, the rest in "+N". Foot: Launch or Stop, the team
// buttons and Show while they fit on one line, and ProfileMenu, which takes the rest. A running
// tile carries the accent ring. The tile is presentational: it raises an event and the list
// runs the write and reloads.

import { useRef, type ReactNode } from "react";
import { profileColor } from "@antidetect/contracts";
import type { GroupRecord, ProfileSummary, ProfileWarmupSummary, StatusRecord, TeamStatusView, TileStatus, TransferKind } from "../api/types.ts";
import { Button } from "../ui/Button.tsx";
import { ChipLines, useLineFit, type ChipLineItem } from "../ui/ChipLines.tsx";
import { Icon } from "../ui/icons.tsx";
import { Chip, ChipButton, type Tone } from "../ui/layout.tsx";
import { chromeLabel, scoreBand, trustScoreLabel } from "../app/formatDevice.ts";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";
import type { MoveTarget } from "./GroupMoveList.tsx";
import { bandTones, ProfileLocale, proxyChipText, proxyTones, StateChip } from "./profileChips.tsx";
import { footItems, ProfileMenu, type OverflowItem, type ProfileActions } from "./ProfileMenu.tsx";
import { TEAM_OFF } from "./team/TeamContext.tsx";
import { teamTileModel, type TeamTileModel } from "./team/tileTeam.ts";

export interface ProfileTileProps extends Omit<ProfileActions, "onMove"> {
  profile: ProfileSummary;
  // The live status to show, which may be the optimistic "launching" the list
  // sets on a click before the core confirms it.
  status: TileStatus;
  // The user status entry of profile.status; undefined until the list has loaded.
  statusLabel?: StatusRecord;
  selected: boolean;
  // A selection exists, so every tile shows its select box.
  selecting: boolean;
  onToggle(id: string, shift: boolean): void;
  // The team of this core; absent means no team.
  team?: TeamStatusView;
  // The groups of Move to group, and the group that the list shows (G2, G3).
  groups?: GroupRecord[];
  currentGroupId?: string | null;
  onMove?(id: string, target: MoveTarget): void;
}

const busyLabels: Record<TransferKind, string> = {
  export: "Exporting",
  backup: "Backing up",
  restore: "Restoring",
};

interface FootButton {
  item: OverflowItem;
  node: ReactNode;
}

export function ProfileTile(props: ProfileTileProps) {
  const { profile, status } = props;
  const active = status === "running" || status === "launching";
  const hidden = status === "running" && profile.display === "hidden";
  const model = teamTileModel(profile, status, props.team ?? TEAM_OFF);
  const busy = profile.busyOperation;
  const buttons = footButtons(props, model, hidden);
  const footRef = useRef<HTMLDivElement>(null);
  const fit = useLineFit(footRef, 1, buttons.length, buttons.map((button) => button.item.label).join("\n"));

  const classes = ["profile-tile"];
  if (active) classes.push("profile-tile-running");
  if (props.selected) classes.push("profile-tile-selected");
  if (props.selecting) classes.push("profile-tile-selecting");

  return (
    <article
      className={classes.join(" ")}
      aria-label={profile.name}
      style={{ borderLeftColor: profileColor(profile.id, profile.color) }}
    >
      <header className="tile-head">
        <span className="tile-mark">
          <input
            type="checkbox"
            className="tile-check"
            aria-label={`Select ${profile.name}`}
            checked={props.selected}
            onChange={(event) => {
              const native = event.nativeEvent;
              props.onToggle(profile.id, native instanceof MouseEvent && native.shiftKey);
            }}
          />
          <ProfileAvatar id={profile.id} name={profile.name} color={profile.color} />
        </span>
        <div className="tile-title">
          <span className="tile-name" title={profile.name}>{profile.name}</span>
          <span className="tile-device">
            <DeviceGlyph mobile={profile.device.formFactor === "mobile"} />
            {profile.device.os}, {chromeLabel(profile.device.chromeVersion, profile.engine)}
          </span>
        </div>
        <span className="tile-locale">
          <ProfileLocale profile={profile} />
        </span>
        {profile.notesPreview ? (
          <span className="tile-note" role="img" aria-label="Notes" title={profile.notesPreview}>
            <Icon name="note" />
          </span>
        ) : null}
      </header>
      <ChipLines className="tile-chips" items={tileChips(props, model, hidden)} />
      <footer className="tile-foot">
        {model.progress !== null ? (
          <div
            className="tile-progress"
            role="progressbar"
            aria-label={`Sync progress of ${profile.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(model.progress * 100)}
          >
            <span style={{ width: `${Math.round(model.progress * 100)}%` }} />
          </div>
        ) : null}
        {active ? (
          <Button size="sm" onClick={() => props.onStop(profile.id)}>
            <Icon name="stop" />
            Stop
          </Button>
        ) : model.launch === "hidden" ? null : (
          <Button
            size="sm"
            variant="primary"
            disabled={model.launch === "disabled" || busy !== null}
            onClick={() => props.onLaunch(profile.id)}
          >
            <Icon name="play" />
            Launch
          </Button>
        )}
        <div className="tile-foot-buttons" ref={footRef}>
          {buttons.map((button, index) => (
            <span key={button.item.key} className="tile-foot-item" data-fit-item="" data-fit-out={index < fit ? undefined : ""}>
              {button.node}
            </span>
          ))}
        </div>
        <ProfileMenu
          profile={profile}
          status={status}
          team={props.team}
          groups={props.groups ?? []}
          currentGroupId={props.currentGroupId ?? null}
          actions={{ ...props, onMove: props.onMove ?? unwiredMove }}
          overflow={buttons.slice(fit).map((button) => button.item)}
        />
      </footer>
    </article>
  );
}

function unwiredMove(): never {
  throw new Error("ProfileTile got no onMove, so Move to group cannot start a batch");
}

// The chip order of T5. The team lead chips, such as "checked out", replace the status chip of
// an idle tile, so they take its place.
function tileChips(props: ProfileTileProps, model: TeamTileModel, hidden: boolean): ChipLineItem[] {
  const { profile, status } = props;
  const chips: ChipLineItem[] = [];
  const chip = (key: string, label: string, tone?: Tone, dot?: string) =>
    chips.push({ key, label, node: <Chip tone={tone} dot={dot}>{label}</Chip> });

  if (status !== "idle" || model.lead.length === 0) {
    chips.push({ key: "status", label: status, node: <StateChip profile={profile} status={status} onRaise={props.onRaise} /> });
  }
  for (const lead of model.lead) chip(`lead-${lead.key}`, lead.text, lead.tone);
  const proxyText = proxyChipText(profile.proxyState, profile.exitCountry, profile.proxyLatencyMs, profile.proxyNextAttemptAt ?? null);
  chip("proxy", proxyText, proxyTones[profile.proxyState]);
  if (props.statusLabel) chip("user-status", props.statusLabel.name, undefined, props.statusLabel.color);
  if (profile.engine.behindStable) chip("behind", "behind stable", "warn");
  chip("trust", trustScoreLabel(profile.trustScore), bandTones[scoreBand(profile.trustScore)]);
  if (profile.cdp !== null) chip("cdp", profile.cdp.connected ? "CDP in use" : "CDP open", "warn");
  if (hidden) chip("hidden", "Hidden");
  const warmup = profile.warmup;
  if (warmup !== null && warmup.state !== "done") {
    chips.push({
      key: "warmup",
      label: warmupText(warmup),
      node: <WarmupChip warmup={warmup} onOpen={() => props.onOpenWarmup(warmup.planId, profile.id)} />,
    });
  }
  if (profile.sync) chip("sync", profile.sync === "leader" ? "Leader" : "Follower");
  const busy = profile.busyOperation;
  if (busy !== null) {
    chip("busy", profile.busyProgress === null ? busyLabels[busy] : `${busyLabels[busy]} ${profile.busyProgress} %`);
  }
  for (const extra of model.extra) chip(`team-${extra.key}`, extra.text, extra.tone);
  for (const tag of profile.tags) chip(`tag-${tag.id}`, tag.name, undefined, tag.color);
  return chips;
}

// The foot items as buttons: a team action as a quiet button, Show with its icon.
function footButtons(props: ProfileTileProps, model: TeamTileModel, hidden: boolean): FootButton[] {
  return footItems(props.profile.id, model, hidden, props).map((item) => ({
    item,
    node:
      item.key === "show" ? (
        <Button size="sm" title="Move this profile to the desktop" onClick={item.onSelect}>
          <Icon name="eye" />
          Show
        </Button>
      ) : (
        <Button
          size="sm"
          variant="quiet"
          className={item.danger ? "btn-danger-text" : undefined}
          disabled={item.disabled}
          onClick={item.onSelect}
        >
          {item.label}
        </Button>
      ),
  }));
}

function warmupText(warmup: ProfileWarmupSummary): string {
  return `${warmup.state === "paused" ? "Warm-up paused" : "Warm-up"} ${warmup.done}/${warmup.total}`;
}

function WarmupChip({ warmup, onOpen }: { warmup: ProfileWarmupSummary; onOpen(): void }) {
  const paused = warmup.state === "paused";
  return (
    <ChipButton
      tone={paused ? "warn" : "neutral"}
      title={`${paused ? "Warm-up paused. " : ""}Open the warm-up progress`}
      onClick={onOpen}
    >
      {warmupText(warmup)}
    </ChipButton>
  );
}

interface MenuItemProps {
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick(): void;
}

export function MenuItem({ label, danger, disabled, onClick }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? "menu-item menu-item-danger" : "menu-item"}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function DeviceGlyph({ mobile }: { mobile: boolean }) {
  return (
    <span className="tile-device-glyph" role="img" aria-label={mobile ? "Phone" : "Desktop"}>
      <Icon name={mobile ? "phone" : "monitor"} size={12} />
    </span>
  );
}
