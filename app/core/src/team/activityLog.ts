// The core side of the activity log (team-sharing spec 2.11, D14). An action
// writes its event to the outbox in the transaction of its local change; flush
// sends the outbox to POST /v1/events. The profile name leaves the core only as
// nameCt, sealed with the current group key at send time.

import { randomUUID } from "node:crypto";
import type { ActivityAction, TeamEventIn } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import { ActivityOutbox, type OutboxCursor, type OutboxEvent } from "./activityOutbox.ts";
import { encryptName } from "./teamCrypto.ts";
import { createTeamEventClient } from "./teamEventClient.ts";
import type { TeamHttp } from "./teamHttp.ts";
import type { TeamActor } from "./teamAuth.ts";
import type { TeamKeyring } from "./teamKeyring.ts";
import type { TeamAccount } from "./teamAccount.ts";

export const ACTIVITY_BATCH_SIZE = 100;

export type ActivityDetailValue = string | number | boolean | string[] | null;

// detail carries no secret value. profile.edited names the changed fields only.
export interface LocalActivityEvent {
  action: ActivityAction;
  actor: TeamActor;
  profileId?: string;
  groupId?: string;
  profileName?: string;
  detail: Record<string, ActivityDetailValue>;
}

export interface ActivityLog {
  // Synchronous: run it inside the db.transaction of the change it records.
  recordInTx(event: LocalActivityEvent): void;
  record(event: LocalActivityEvent): void;
  flush(): Promise<void>;
}

export interface ActivityLogDeps {
  db: Db;
  http: Pick<TeamHttp, "request">;
  keyring: Pick<TeamKeyring, "currentKey">;
  account: Pick<TeamAccount, "status" | "machineId">;
  now?: () => Date;
}

// The token name of the actor rides in detail, so the log shows it without a
// token list read. It is a label, never the token secret.
export const ACTOR_TOKEN_NAME_FIELD = "actorTokenName";

export function createActivityLog(deps: ActivityLogDeps): ActivityLog {
  const outbox = new ActivityOutbox(deps.db);
  const events = createTeamEventClient(deps.http);
  const now = deps.now ?? (() => new Date());
  let flushing: Promise<void> | null = null;

  function recordInTx(event: LocalActivityEvent): void {
    outbox.insert(toOutboxEvent(event, deps.account.machineId(), now()));
  }

  async function sendPending(): Promise<void> {
    const status = deps.account.status();
    if (status.state !== "online" || !status.user) return;
    let after: OutboxCursor | undefined;
    for (;;) {
      const rows = outbox.pending(ACTIVITY_BATCH_SIZE, { actorUserId: status.user.id, after });
      if (rows.length === 0) return;
      const last = rows[rows.length - 1]!;
      after = { at: last.at, id: last.id };
      const ready = rows.flatMap((row) => {
        const sealed = toWireEvent(row, deps.keyring);
        return sealed ? [sealed] : [];
      });
      if (ready.length === 0) continue;
      await events.post(ready);
      outbox.markSent(
        ready.map((event) => event.id),
        now().toISOString(),
      );
    }
  }

  return {
    recordInTx,
    record: (event) => deps.db.transaction(() => recordInTx(event))(),
    // One flush at a time, so the poller and an action never send a row twice.
    flush: () => {
      flushing ??= sendPending().finally(() => {
        flushing = null;
      });
      return flushing;
    },
  };
}

function toOutboxEvent(event: LocalActivityEvent, machineId: string | null, at: Date): OutboxEvent {
  checkDetail(event);
  const detail: Record<string, ActivityDetailValue> = { ...event.detail };
  if (event.actor.tokenName) detail[ACTOR_TOKEN_NAME_FIELD] = event.actor.tokenName;
  return {
    id: randomUUID(),
    at: at.toISOString(),
    actorUserId: event.actor.userId,
    machineId,
    actorTokenId: event.actor.tokenId,
    via: event.actor.via,
    action: event.action,
    profileId: event.profileId ?? null,
    groupId: event.groupId ?? null,
    nameCt: null,
    profileName: event.profileName ?? null,
    detail,
  };
}

// A profile.edited event names fields, never values (spec 2.11).
function checkDetail(event: LocalActivityEvent): void {
  if (event.action !== "profile.edited") return;
  const keys = Object.keys(event.detail);
  const fields = event.detail.fields;
  if (keys.some((key) => key !== "fields") || !Array.isArray(fields)) {
    throw new Error(`a profile.edited event takes detail { fields: string[] } only, got keys ${keys.join(", ") || "(none)"}`);
  }
}

// null keeps the row: its group key has not reached this machine yet.
function toWireEvent(row: OutboxEvent, keyring: Pick<TeamKeyring, "currentKey">): TeamEventIn | null {
  const { actorUserId: _user, machineId: _machine, profileName, ...wire } = row;
  if (profileName === null) return wire;
  if (row.groupId === null) return { ...wire, nameCt: null };
  const key = keyring.currentKey(row.groupId);
  if (!key) return null;
  return { ...wire, nameCt: encryptName(key.key, row.groupId, profileName) };
}
