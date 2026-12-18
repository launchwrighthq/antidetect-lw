// Delete a profile with its data: the lease, the proxy rules with their proxies,
// leases and secrets, the window icon, an unshared proxy row with its keychain
// entry, the cookie imports with their keychain entry, the user-data-dir and the
// row. The row goes last,
// so a delete that fails part way leaves a row that a later sweep finds again.
// An ephemeral profile goes on stop, on engine exit and at core start
// (python-client spec 2.5). The delete runs in sessions.whileIdle, so it never
// runs under a live engine or twice at once.

import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import type { ProxyLeaseService } from "./proxyLeases.ts";
import type { RuleRecords } from "./proxyRules/ruleRecords.ts";
import type { ProxyStore } from "./proxyStore.ts";
import type { CookieImportStore } from "./cookieImportStore.ts";
import type { SessionManager } from "./sessionManager.ts";

export interface ProfileRemovalDeps {
  profiles: ProfileStore;
  proxyStore: ProxyStore;
  proxyLeases: Pick<ProxyLeaseService, "forget">;
  proxyRuleRecords: Pick<RuleRecords, "removeAll" | "forgetLeases">;
  sessions: Pick<SessionManager, "whileIdle">;
  removeWindowIcon?: (profileId: string) => Promise<void>;
  // The cookie import rows and the pending payload (cookie spec 2.5).
  cookieImports?: Pick<CookieImportStore, "removeForProfile">;
}

export async function removeProfileData(deps: ProfileRemovalDeps, profile: BrowserProfile): Promise<void> {
  await deps.proxyLeases.forget(profile.id, true);
  await deps.proxyRuleRecords.removeAll(profile.id);
  if (deps.removeWindowIcon) await deps.removeWindowIcon(profile.id);
  if (profile.proxyId) await deps.proxyStore.removeUnshared(profile.proxyId, profile.id);
  if (deps.cookieImports) await deps.cookieImports.removeForProfile(profile.id);
  await deps.profiles.remove(profile.id);
}

// A profile that is gone or not ephemeral stays as it is. A profile that a
// session or a launch holds stays too: its stop or engine exit deletes it. A
// failure goes to the service journal with the id and the folder; the next core
// start retries.
export async function removeEphemeralProfile(deps: ProfileRemovalDeps, profileId: string): Promise<void> {
  let folder = "an unknown folder";
  try {
    await deps.sessions.whileIdle(profileId, async () => {
      const profile = await deps.profiles.get(profileId);
      if (profile?.ephemeral !== true) return;
      folder = profile.userDataDir;
      await removeProfileData(deps, profile);
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(
      `ephemeral profile ${profileId} at ${folder} was not deleted; the next core start retries: ${reason}\n`,
    );
  }
}

export async function sweepEphemeralProfiles(deps: ProfileRemovalDeps): Promise<void> {
  for (const profile of await deps.profiles.list({ ephemeral: true })) {
    await removeEphemeralProfile(deps, profile.id);
  }
}

// The local copy of a team profile that the server deleted (team-sharing spec
// 2.3). A running copy stays, and the user deletes it after its stop.
export async function removeTeamCopy(deps: ProfileRemovalDeps, profileId: string): Promise<void> {
  const removed = await deps.sessions.whileIdle(profileId, async () => {
    const profile = await deps.profiles.get(profileId);
    if (profile) await removeProfileData(deps, profile);
  });
  if (!removed) process.stderr.write(`team profile ${profileId} was deleted on the server; its running copy stays; delete it after it stops\n`);
}
