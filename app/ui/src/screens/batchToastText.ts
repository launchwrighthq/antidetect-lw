// The texts and the tone of a batch toast (home-layout spec 2.7, table 2.7 and N5).

import type { BatchAction, BatchDto } from "../api/types.ts";
import type { ToastTone } from "../ui/Toasts.tsx";
import type { MoveUndo } from "./GroupMoveList.tsx";
import { isBatchLive } from "./useBatch.ts";

const RUNNING_VERB: Record<BatchAction, string> = {
  createFromCsv: "Creating",
  createMany: "Creating",
  launch: "Launching",
  stop: "Stopping",
  delete: "Deleting",
  clone: "Cloning",
  selfTest: "Testing",
  assignProxy: "Assigning proxies to",
  move: "Moving",
  tags: "Changing tags on",
  restore: "Restoring",
};

const DONE_VERB: Record<BatchAction, string> = {
  createFromCsv: "Created",
  createMany: "Created",
  launch: "Launched",
  stop: "Stopped",
  delete: "Deleted",
  clone: "Cloned",
  selfTest: "Tested",
  assignProxy: "Assigned proxies to",
  move: "Moved",
  tags: "Changed tags on",
  restore: "Restored",
};

export interface BatchNames {
  groupName(id: string): string | undefined;
  // The groups of the profiles before a move, when the home recorded them.
  undo?: MoveUndo;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function profiles(count: number): string {
  return plural(count, "profile", "profiles");
}

export function runningTitle(batch: BatchDto): string {
  return `${RUNNING_VERB[batch.action]} ${profiles(batch.total)}`;
}

// "Shopper-01" for one profile, "12 profiles" for a clean batch, "11 of 12 profiles" otherwise.
function subject(batch: BatchDto): string {
  const done = batch.counts.done;
  if (done < batch.total) return `${done} of ${profiles(batch.total)}`;
  const only = batch.total === 1 ? batch.items[0]?.label : undefined;
  return only ?? profiles(batch.total);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function moveText(batch: BatchDto, names: BatchNames): string {
  const { groupId, groupName } = batch.params;
  if (typeof groupName === "string") return `Moved ${subject(batch)} to ${groupName}`;
  if (typeof groupId === "string") return `Moved ${subject(batch)} to ${names.groupName(groupId) ?? "the group"}`;
  const earlier = (names.undo ?? []).flatMap((entry) => (entry.groupId === null ? [] : [entry.groupId]));
  const from = earlier.length === 1 ? names.groupName(earlier[0]!) : undefined;
  const fallback = batch.total === 1 ? "its group" : "their groups";
  return `Moved ${subject(batch)} out of ${from ?? fallback}`;
}

function tagsText(batch: BatchDto): string {
  const add = stringList(batch.params.add);
  const remove = stringList(batch.params.remove);
  if (add.length > 0 && remove.length === 0) return `Added ${add.join(", ")} to ${subject(batch)}`;
  if (remove.length > 0 && add.length === 0) return `Removed ${remove.join(", ")} from ${subject(batch)}`;
  return `${DONE_VERB.tags} ${subject(batch)}`;
}

export function resultText(batch: BatchDto, names: BatchNames): string {
  const text =
    batch.action === "move"
      ? moveText(batch, names)
      : batch.action === "tags"
        ? tagsText(batch)
        : `${DONE_VERB[batch.action]} ${subject(batch)}`;
  return batch.state === "cancelled" ? `${text}, then cancelled` : text;
}

export function batchToastTone(batch: BatchDto): ToastTone {
  if (isBatchLive(batch.state)) return "info";
  return batch.state === "finished" && batch.counts.done === batch.total ? "ok" : "danger";
}
