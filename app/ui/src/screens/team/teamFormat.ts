// Text formats of the team screens (team-sharing spec 2.15 boards). Times show in the local
// zone of the viewer: "13:40", "2026-11-29", "2026-11-22 14:31".

import { TEAM_EVENT_SKEW_SECONDS } from "@antidetect/contracts";
import type { TeamStatusView } from "../../api/types.ts";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatClock(iso: string): string {
  const date = new Date(iso);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDay(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDateTime(iso: string): string {
  return `${formatDay(iso)} ${formatClock(iso)}`;
}

// "4 s ago", "3 min ago", "2 h ago", or the day for anything older than a day.
export function formatAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return formatDay(iso);
}

// Whole megabytes from 1 MB up, as the boards show "41 MB".
export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} kB`;
  return `${Math.round(bytes / 1_000_000)} MB`;
}

// An event sent more than 120 s after it happened shows both times (spec 2.11, R302).
export function sentLate(at: string, receivedAt: string | null): boolean {
  if (receivedAt === null) return false;
  return Math.abs(new Date(receivedAt).getTime() - new Date(at).getTime()) > TEAM_EVENT_SKEW_SECONDS * 1000;
}

export function roleLabel(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

// pending_approval means no group key yet (spec 2.3). An approved machine of a user with no
// group grant stays there, so it shows that it waits for a key, not for an approval.
export function pendingText(status: TeamStatusView): string {
  return status.machine?.approved ? "approved, no group key yet" : "waiting for approval";
}
