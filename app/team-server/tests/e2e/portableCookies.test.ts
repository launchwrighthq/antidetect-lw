// R210: a team profile downloaded on another install keeps its cookies, and
// the saved password stays behind with a report of one (spec 2.8, D12). Core B
// restores through the profile-backup-transfer rule: the cookie files go, and
// the plaintext cookie list of the archive becomes a pending import that the
// same launch applies to the engine (cookie-import-export spec 2.5).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCookies, seedSavedLogin } from "./support/chromiumFixtures.ts";
import { createProfile, launchOk, shareProfile, waitTeam } from "./support/profiles.ts";
import { waitFor } from "./support/http.ts";
import { openJoinedTeam, POLL_WAIT_MS, type TeamHarness } from "./support/teamHarness.ts";

function cookieImports(dataDir: string, profileId: string): Array<{ state: string; counts_json: string }> {
  const db = new DatabaseSync(join(dataDir, "app.db"), { readOnly: true });
  try {
    return db.prepare("SELECT state, counts_json FROM cookie_imports WHERE profile_id = ?").all(profileId) as Array<{
      state: string;
      counts_json: string;
    }>;
  } finally {
    db.close();
  }
}

describe("R210 portable cookies across installs", () => {
  let harness: TeamHarness;

  beforeAll(async () => {
    harness = await openJoinedTeam();
  }, 400_000);

  afterAll(async () => {
    await harness?.close();
  }, 120_000);

  it("applies the test cookie on core B and leaves the saved password behind with a report", async () => {
    const { a, b } = harness;
    const cookie = { host: ".cookies.example.test", name: "e2e_session", value: `v-${randomBytes(8).toString("hex")}` };
    const id = await createProfile(a.core, { name: `R210-${randomBytes(4).toString("hex")}` });
    await seedCookies(a.core.userDataDir(id), cookie);
    await seedSavedLogin(a.core.userDataDir(id), "https://login.example.test", "e2e-user");
    await shareProfile(a.core, id, await harness.defaultGroupId());
    await waitTeam(b.core, id, "listed on core B", () => true);

    const launched = await launchOk(b.core, id);
    expect(launched).toMatchObject({ restore: { revision: 1, passwordsLeftBehind: 1, cookiesQueued: 1 } });
    expect(existsSync(join(b.core.userDataDir(id), "Default", "Login Data"))).toBe(false);
    const [applied] = cookieImports(b.core.dataDir, id);
    expect(applied?.state).toBe("applied");
    expect(JSON.parse(applied!.counts_json)).toMatchObject({ written: 1, refused: 0 });
    const jar = await b.core.api.get<{ running: boolean; count: number; domains: Array<{ domain: string; count: number }> }>(
      `/api/profiles/${encodeURIComponent(id)}/cookies`,
    );
    expect(jar).toMatchObject({ running: true, count: 1, domains: [{ domain: "cookies.example.test", count: 1 }] });

    const launchEvent = await waitFor("the launch event of core B reaches the log", POLL_WAIT_MS, async () => {
      const activity = await b.core.api.get<{ events: Array<{ action: string; detail: Record<string, unknown> }> }>(
        `/api/activity?profile=${encodeURIComponent(id)}`,
      );
      return activity.events.find((event) => event.action === "profile.launched");
    });
    expect(launchEvent.detail).toMatchObject({ passwordsLeftBehind: 1, cookiesQueued: 1 });
  }, 300_000);
});
