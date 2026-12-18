// Tags and the status label of a team record travel by name and color, since
// their ids are local to an install (profile-organisation spec 2.3, 2.4). A
// name matches a local tag or status case-insensitively. A local match keeps
// its own color; a name with no match is created with the record's color.

import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";

export interface RecordLabel {
  name: string;
  color: string;
}

type LabelStore = Pick<ProfileStore, "listTags" | "createTag" | "listStatuses" | "createStatus">;

export function recordTags(profile: BrowserProfile): RecordLabel[] {
  return (profile.tags ?? []).map(({ name, color }) => ({ name, color }));
}

export async function recordStatus(store: LabelStore, statusId: string): Promise<RecordLabel | null> {
  const status = (await store.listStatuses()).find((item) => item.id === statusId);
  return status ? { name: status.name, color: status.color } : null;
}

export async function localTagIds(store: LabelStore, labels: RecordLabel[]): Promise<string[]> {
  const byName = new Map((await store.listTags()).map((tag) => [tag.name.toLowerCase(), tag.id]));
  const ids: string[] = [];
  for (const label of labels) {
    const key = label.name.toLowerCase();
    const id = byName.get(key) ?? (await store.createTag({ name: label.name, color: label.color })).id;
    byName.set(key, id);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

// A record from before the label field carries only the status id: it applies
// when this install has that id, and otherwise the local status stays.
export async function localStatusId(
  store: LabelStore,
  label: RecordLabel | null | undefined,
  statusId: string,
): Promise<string | undefined> {
  const statuses = await store.listStatuses();
  if (label) {
    const found = statuses.find((status) => status.name.toLowerCase() === label.name.toLowerCase());
    return found ? found.id : (await store.createStatus({ name: label.name, color: label.color })).id;
  }
  return statuses.some((status) => status.id === statusId) ? statusId : undefined;
}

// The status a new local row starts with when the record names none this install knows.
export async function firstStatusId(store: LabelStore): Promise<string> {
  const first = (await store.listStatuses())[0];
  if (!first) throw new Error("profile_statuses is empty; openDatabase seeds it, so the database was changed by hand");
  return first.id;
}
