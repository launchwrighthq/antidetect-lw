// The cookie row of the role table (team-sharing spec 2.5, Q2): a member or
// viewer cannot export a team profile's cookies, a viewer cannot import, and
// an export of a team profile records profile.exported.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TeamRole } from "@antidetect/contracts";
import { openDatabase, type BrowserProfile } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import { CookieImportStore } from "../../src/cookieImportStore.ts";
import type { LaunchedSession } from "../../src/sessionManager.ts";
import { TeamCookieService } from "../../src/team/teamCookieService.ts";
import type { TeamEventInput } from "../../src/team/teamSync.ts";
import type { TeamProfileRow } from "../../src/team/teamProfileStore.ts";

const GROUP = "g-team";
const COOKIE_FILE = JSON.stringify([{ name: "sid", value: "v", domain: "shop.example", path: "/" }]);

describe("team cookie files", () => {
  let dir: string;
  let service: TeamCookieService;
  let events: TeamEventInput[];
  let role: TeamRole;
  let online: boolean;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "team-cookies-"));
    const db = openDatabase(join(dir, "app.db"));
    events = [];
    role = "member";
    online = true;
    const session = { automation: { getCookies: async () => [] } } as unknown as LaunchedSession;
    service = new TeamCookieService(
      {
        profiles: { get: async (id: string) => ({ id, name: `Name ${id}` }) as BrowserProfile },
        sessions: { get: () => session, isLaunching: () => false },
        store: new CookieImportStore(db, createInMemoryKeychain()),
        proxyStore: { record: () => null },
      },
      {
        store: { get: (id: string) => (id === "team-1" ? ({ profileId: id, teamGroupId: GROUP } as TeamProfileRow) : null) },
        identity: { isOnline: () => online, subject: () => ({ role, grants: { [GROUP]: "admin" } }) },
        activity: { record: (event) => events.push(event) },
      },
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("refuses a member's cookie export of a team profile with forbidden_role", async () => {
    await expect(service.exportCookies("team-1", { format: "json" })).rejects.toMatchObject({
      statusCode: 403,
      code: "forbidden_role",
      fields: { action: "profile.export", role: "member" },
    });
    expect(events).toEqual([]);
  });

  it("exports for an admin, also offline, and records profile.exported", async () => {
    role = "admin";
    online = false;
    await service.exportCookies("team-1", { format: "netscape" });
    expect(events).toEqual([
      { action: "profile.exported", profileId: "team-1", groupId: GROUP, profileName: "Name team-1", detail: { kind: "cookies", format: "netscape" } },
    ]);
  });

  it("refuses a viewer's import and an offline import of a team profile", async () => {
    role = "viewer";
    await expect(service.importCookies("team-1", { text: COOKIE_FILE, format: "auto", mode: "merge", dryRun: true })).rejects.toMatchObject({
      statusCode: 403,
      code: "forbidden_role",
    });
    role = "member";
    online = false;
    await expect(service.importCookies("team-1", { text: COOKIE_FILE, format: "auto", mode: "merge", dryRun: true })).rejects.toMatchObject({
      statusCode: 409,
      code: "team_offline",
    });
  });

  it("lets a member export and import a local profile and records nothing", async () => {
    await service.exportCookies("local-1", { format: "json" });
    const report = await service.importCookies("local-1", { text: COOKIE_FILE, format: "auto", mode: "merge", dryRun: true });
    expect(report).toBeDefined();
    expect(events).toEqual([]);
  });
});
