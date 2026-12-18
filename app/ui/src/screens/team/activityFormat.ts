// The Detail and User cells of the Activity screen (team-sharing spec 2.11, board activity.svg):
// "hidden, revision 18 downloaded", "user, revision 18 uploaded, 41 MB", "worker-desktop (token)".
// A target user shows as the e-mail that users gives for the id. A detail field this file does
// not know shows as "name value".

import type { ActivityEventView } from "../../api/types.ts";
import { formatBytes } from "./teamFormat.ts";

type Part = (value: unknown, users: ReadonlyMap<string, string>) => string | null;

const text = (value: unknown) => (value === null || value === undefined ? null : String(value));

const PARTS: Record<string, Part> = {
  display: text,
  reason: text,
  kind: text,
  revisionDownloaded: (value) => (value === null ? null : `revision ${String(value)} downloaded`),
  revisionUploaded: (value) => (value === null ? null : `revision ${String(value)} uploaded`),
  revision: (value) => `revision ${String(value)}`,
  sizeBytes: (value) => (typeof value === "number" ? formatBytes(value) : null),
  fields: (value) => (Array.isArray(value) ? value.join(", ") : text(value)),
  kept: (value) => `kept ${String(value)}`,
  previousHolder: (value) => `holder ${String(value)}`,
  previousMachine: (value) => (value === null ? null : `was on ${String(value)}`),
  previousUser: text,
  role: (value) => `role ${String(value)}`,
  oldRole: (value) => (value === null ? null : `was ${String(value)}`),
  newRole: (value) => `now ${String(value)}`,
  targetUserId: (value, users) => (typeof value === "string" ? (users.get(value) ?? `user ${value.slice(0, 8)}`) : null),
  grants: (value) => (Array.isArray(value) ? `${value.length} group grants` : null),
  passwordsLeftBehind: (value) => (typeof value === "number" && value > 0 ? `${value} saved passwords left behind` : null),
  cookiesQueued: (value) => (typeof value === "number" && value > 0 ? `${value} cookies queued` : null),
  serverRev: (value) => (value === null ? null : `server revision ${String(value)}`),
  cause: text,
  // The machine name shows in its own column.
  machineId: () => null,
  machine: text,
  machineName: text,
  tokenName: text,
  group: text,
  groupName: text,
};

export function activityDetail(event: ActivityEventView, users: ReadonlyMap<string, string>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(event.detail)) {
    const part = key in PARTS ? PARTS[key]!(value, users) : `${key} ${JSON.stringify(value)}`;
    if (part !== null && part.length > 0) parts.push(part);
  }
  if (event.via === "agent-token") parts.push("via agent-token");
  return parts.join(", ");
}

export function activityUser(event: ActivityEventView): string {
  return event.tokenName ? `${event.tokenName} (token)` : event.user;
}
