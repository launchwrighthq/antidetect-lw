// The launch set of one profile (profile-extensions spec 2.5, D4): the group's
// extensions, plus the profile's on rows, minus its off rows, sorted by id so
// the engine switch is the same for the same set.

export interface LaunchSetRow {
  extensionId: string;
  state: "on" | "off" | null;
}

export function launchSet(groupRows: readonly string[], profileRows: readonly LaunchSetRow[]): string[] {
  const ids = new Set(groupRows);
  for (const row of profileRows) if (row.state === "on") ids.add(row.extensionId);
  for (const row of profileRows) if (row.state === "off") ids.delete(row.extensionId);
  return [...ids].sort();
}
