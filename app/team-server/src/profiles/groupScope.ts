import { effectiveGroupLevel, type ScopedTeamSubject } from "@antidetect/contracts";

// The groups whose profiles and events a subject may read (spec 2.5): "all"
// for an owner or admin with no token scope, else the listed group ids.
export function readableGroups(subject: ScopedTeamSubject): "all" | string[] {
  if (subject.groupScope === undefined && effectiveGroupLevel(subject, undefined) !== null) return "all";
  const candidates = subject.groupScope ?? Object.keys(subject.grants);
  return candidates.filter((groupId) => effectiveGroupLevel(subject, groupId) !== null);
}
