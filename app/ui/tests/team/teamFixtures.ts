// The team data of the boards of team-sharing spec 2.15: the owner's laptop, online, with the
// members, machines, tokens and six team profiles of home-tiles.svg.

import type {
  ActivityEventView,
  AgentTokenRecord,
  ProfileSummary,
  ProfileTeamView,
  TeamGroupView,
  TeamMachineView,
  TeamMember,
  TeamStatusView,
} from "../../src/api/types.ts";
import { sampleProfiles } from "../fakeClient.ts";

export const NOW = "2026-11-22T14:40:00Z";

export function ownerStatus(part: Partial<TeamStatusView> = {}): TeamStatusView {
  return {
    state: "online",
    serverUrl: "https://team.example.com",
    user: { id: "u-owner", email: "owner@example.com" },
    role: "owner",
    machine: { id: "m-laptop", name: "laptop", fingerprint: "4F2A 91C0 7DE3 0B55 1A2B 3C4D", approved: true },
    lastContactAt: new Date(Date.now() - 4000).toISOString(),
    ...part,
  };
}

export function memberStatus(part: Partial<TeamStatusView> = {}): TeamStatusView {
  return ownerStatus({
    user: { id: "u-bob", email: "bob@example.com" },
    role: "member",
    grants: { "tg-sales": "member", "tg-ads": "viewer" },
    ...part,
  });
}

export function teamGroups(): TeamGroupView[] {
  return [
    { id: "tg-sales", name: "Sales", isDefault: true, keyVersion: 1, rotationDue: false },
    { id: "tg-ads", name: "Ads", isDefault: false, keyVersion: 1, rotationDue: false },
    { id: "tg-support", name: "Support", isDefault: false, keyVersion: 1, rotationDue: false },
  ];
}

export function teamMembers(): TeamMember[] {
  return [
    { id: "u-owner", email: "owner@example.com", role: "owner", disabledAt: null, grants: [] },
    { id: "u-alice", email: "alice@example.com", role: "admin", disabledAt: null, grants: [] },
    {
      id: "u-bob",
      email: "bob@example.com",
      role: "member",
      disabledAt: null,
      grants: [
        { groupId: "tg-sales", level: "member" },
        { groupId: "tg-ads", level: "viewer" },
      ],
    },
    {
      id: "u-lena",
      email: "contractor.lena@agency-partner.example",
      role: "viewer",
      disabledAt: null,
      grants: [{ groupId: "tg-support", level: "viewer" }],
    },
  ];
}

// The public key of alice-laptop: 32 bytes 0x01..0x20 in base64.
export const ALICE_KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, index) => index + 1)));

export function teamMachines(): TeamMachineView[] {
  const base = { os: "linux", publicKey: ALICE_KEY, revokedAt: null, lastSeenAt: null };
  return [
    { ...base, id: "m-laptop", userId: "u-owner", userEmail: "owner@example.com", name: "laptop", approvedAt: "2026-11-20T10:00:00Z" },
    { ...base, id: "m-desktop", userId: "u-owner", userEmail: "owner@example.com", name: "linux-desktop", approvedAt: "2026-11-20T11:00:00Z" },
    { ...base, id: "m-alice", userId: "u-alice", userEmail: "alice@example.com", name: "alice-laptop", approvedAt: null },
  ];
}

export function agentTokens(): AgentTokenRecord[] {
  return [
    {
      id: "tok-worker",
      name: "worker-desktop",
      roleCap: "member",
      groupIds: ["tg-sales"],
      expiresAt: "2027-02-20T00:00:00Z",
      revokedAt: null,
      lastUsedAt: new Date(Date.now() - 180_000).toISOString(),
    },
  ];
}

interface TeamViewPart extends Omit<Partial<ProfileTeamView>, "lock" | "sync"> {
  lock?: Partial<ProfileTeamView["lock"]>;
  sync?: Partial<ProfileTeamView["sync"]>;
}

function teamView(part: TeamViewPart): ProfileTeamView {
  return {
    groupId: part.groupId ?? "tg-sales",
    groupName: part.groupName ?? "Sales",
    lock: { state: "free", kind: null, machineName: null, userName: null, since: null, until: null, ...part.lock },
    sync: { state: "synced", localRev: 18, headRev: 18, progress: null, ...part.sync },
    conflict: part.conflict ?? null,
  };
}

export function teamProfile(id: string, name: string, team: ProfileTeamView, part: Partial<ProfileSummary> = {}): ProfileSummary {
  return { ...sampleProfiles()[1]!, id, name, tileStatus: "idle", display: null, team, ...part };
}

// The six tiles of home-tiles.svg.
export function boardProfiles(): ProfileSummary[] {
  return [
    teamProfile("p-1", "Shopper-US-01", teamView({ lock: { state: "mine", kind: "run", machineName: "laptop", userName: "owner@example.com", since: NOW } }), {
      tileStatus: "running",
      display: "visible",
    }),
    teamProfile("p-2", "Seller-DE-02", teamView({ lock: { state: "other", kind: "run", machineName: "linux-desktop", userName: "Alice", since: "2026-11-22T13:40:00" } })),
    teamProfile("p-3", "Ads-UK-03", teamView({ groupId: "tg-ads", groupName: "Ads", lock: { state: "stopping", kind: "run", machineName: "linux-desktop", userName: "Alice" } })),
    teamProfile("p-4", "Support-NL-04", teamView({ groupId: "tg-support", groupName: "Support", lock: { state: "mine", kind: "run" }, sync: { state: "uploading", progress: 0.64 } })),
    teamProfile(
      "p-5",
      "Seller-DE-07",
      teamView({
        sync: { state: "conflict", localRev: 8, headRev: 9 },
        conflict: {
          mine: { machineName: "laptop", userName: "bob", at: "2026-11-22T11:58:00", sizeBytes: 38_000_000 },
          server: { machineName: "linux-desktop", userName: "Alice", at: "2026-11-22T12:31:00", sizeBytes: 41_000_000 },
        },
      }),
    ),
    teamProfile("p-6", "Shopper-US-09", teamView({ sync: { state: "not_on_machine", localRev: 0, headRev: 3 } })),
  ];
}

export function checkoutProfile(state: "mine" | "other"): ProfileSummary {
  return teamProfile(
    "p-co",
    "Seller-DE-02",
    teamView({ lock: { state, kind: "checkout", machineName: "laptop", userName: "owner@example.com", since: NOW, until: "2026-11-29T12:00:00" } }),
  );
}

export function activityEvents(): ActivityEventView[] {
  const base = { receivedAt: null, tokenName: null, via: "ui" as const, groupId: "tg-sales" };
  return [
    { ...base, id: "e1", at: "2026-11-22T14:31:00", userId: "u-alice", user: "alice@example.com", machineId: "m-desktop", machineName: "linux-desktop", action: "profile.launched", profileId: "p-2", profileName: "Seller-DE-02", detail: { display: "hidden", revisionDownloaded: 18 } },
    { ...base, id: "e2", at: "2026-11-22T14:30:00", userId: "u-owner", user: "owner@example.com", machineId: "m-laptop", machineName: "laptop", action: "profile.stopped", profileId: "p-2", profileName: "Seller-DE-02", detail: { reason: "user", revisionUploaded: 18, sizeBytes: 41_000_000 } },
    { ...base, id: "e3", at: "2026-11-22T14:12:00", userId: "u-owner", user: "owner@example.com", tokenName: "worker-desktop", via: "agent-token", machineId: "m-desktop", machineName: "linux-desktop", action: "profile.launched", profileId: "p-1", profileName: "Shopper-US-01", detail: { display: "hidden" } },
    { ...base, id: "e4", at: "2026-11-22T14:02:00", receivedAt: "2026-11-22T14:29:00", userId: "u-bob", user: "bob@example.com", machineId: "m-bob-pc", machineName: "bob-pc", action: "profile.edited", profileId: "p-3", profileName: "Ads-UK-03", detail: { fields: ["proxy", "timezoneOverride"] } },
    { ...base, id: "e5", at: "2026-11-22T13:20:00", userId: "u-owner", user: "owner@example.com", machineId: "m-laptop", machineName: "laptop", action: "machine.approved", profileId: null, profileName: null, groupId: null, detail: { machine: "alice-laptop" } },
  ];
}
