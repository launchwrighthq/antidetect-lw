// What a live load left open after an install or a group assignment (marketplace spec 2.7, R11,
// R12). A needs_restart entry shows the restart banner of the profile, with Restart. A failed
// entry shows a warning that names the profile and the message.

import { useState } from "react";
import type { LiveLoadEntry } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { toError } from "../../app/useAsync.ts";
import { Banner } from "../../ui/layout.tsx";
import { failedText, liveLoadFailures, liveLoadWith, restartReason } from "./liveLoadText.ts";

export interface LiveLoadBannersProps {
  extensionName: string;
  liveLoad: LiveLoadEntry[];
  onRestarted(profileId: string): void;
}

export function LiveLoadBanners({ extensionName, liveLoad, onRestarted }: LiveLoadBannersProps) {
  const client = useCoreClient();
  const [restarting, setRestarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The new session takes the display of the old one, so a hidden profile stays hidden.
  async function restart(profileId: string) {
    setRestarting(profileId);
    setError(null);
    try {
      const profile = (await client.listProfiles()).find((row) => row.id === profileId);
      await client.stopProfile(profileId);
      await client.launchProfile(profileId, profile?.display ?? "visible");
      onRestarted(profileId);
    } catch (caught) {
      setError(toError(caught).message);
    } finally {
      setRestarting(null);
    }
  }

  return (
    <>
      {liveLoadWith(liveLoad, "needs_restart").map((entry) => (
        <Banner key={entry.profileId} tone="ok">
          <div className="ext-banner-line">
            <span>
              {entry.profileName} is running. Restart it to load {extensionName}. {restartReason(entry)}
            </span>
            <button
              type="button"
              className="ext-link"
              aria-label={`Restart ${entry.profileName}`}
              disabled={restarting !== null}
              onClick={() => void restart(entry.profileId)}
            >
              {restarting === entry.profileId ? "Restarting" : "Restart"}
            </button>
          </div>
        </Banner>
      ))}
      {liveLoadFailures(liveLoad).map((entry) => (
        <Banner key={entry.profileId} tone="warn">
          {failedText(entry, extensionName)}
        </Banner>
      ))}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </>
  );
}
