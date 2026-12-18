// The tag and start-page port that bulk-actions batches use (bulk-actions spec D16),
// served by the profile store and the options store of organisation spec 2.3 and 2.9.

import type { ProfileStore } from "@antidetect/profiles";
import type { OrganisationPort } from "./batchPlan.ts";
import type { ProfileOptionsStore } from "./profileOptionsStore.ts";
import { normalizeStartPages } from "./startPages.ts";

export function organisationPort(
  profiles: Pick<ProfileStore, "listTags" | "createTag" | "assignTag">,
  profileOptions: ProfileOptionsStore,
): OrganisationPort {
  return {
    listTags: () => profiles.listTags(),
    createTag: (input) => profiles.createTag(input),
    assignTag: (tagId, profileIds, mode) => profiles.assignTag(tagId, profileIds, mode),
    writeStartPages: async (profileId, urls) => {
      profileOptions.set(profileId, { ...profileOptions.get(profileId), startPages: normalizeStartPages(urls) });
    },
  };
}
