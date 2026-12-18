// The cookie file service with the team checks (team-sharing spec 2.5, Q2).
// On a team profile, an import is an edit and a cookie export needs the
// export right, so a member or viewer gets 403 forbidden_role. An export of
// a team profile records profile.exported. A local profile passes unchanged.

import type { CookieExportRequest, CookieImportReport } from "@antidetect/contracts";
import { CookieService, type CookieDownload, type CookieImportInput, type CookieServiceDeps } from "../cookieService.ts";
import { teamRowFor, type TeamProfileAccess } from "./teamProfileAccess.ts";
import type { TeamActivity } from "./teamSync.ts";

export interface CookieTeam extends TeamProfileAccess {
  activity: Pick<TeamActivity, "record">;
}

export class TeamCookieService extends CookieService {
  constructor(
    private readonly cookieDeps: CookieServiceDeps,
    private readonly team: CookieTeam,
  ) {
    super(cookieDeps);
  }

  override async importCookies(profileId: string, input: CookieImportInput): Promise<CookieImportReport> {
    teamRowFor(this.team, profileId, "profile.edit");
    return super.importCookies(profileId, input);
  }

  override async exportDownload(profileId: string, request: CookieExportRequest): Promise<CookieDownload> {
    const row = teamRowFor(this.team, profileId, "profile.export", { online: false });
    const download = await super.exportDownload(profileId, request);
    if (row) {
      const profile = await this.cookieDeps.profiles.get(profileId);
      this.team.activity.record({
        action: "profile.exported",
        profileId,
        groupId: row.teamGroupId,
        profileName: profile?.name ?? null,
        detail: { kind: "cookies", format: request.format },
      });
    }
    return download;
  }
}
