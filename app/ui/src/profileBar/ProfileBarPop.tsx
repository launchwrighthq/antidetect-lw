// The page of the engine bubble (one-window-in-engine 2.8, D8): the launch menu, the bar menu or
// the hover card of one tab. The root is inline-block, so the engine sizes the bubble to it, up
// to 480 by 640 px, and a longer list scrolls inside. A choice runs its core write, then closes
// the bubble. A failed write keeps the bubble open and names the failure. Escape closes it.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ENGINE_POP_CLOSE_PATH,
  ENGINE_SHOW_MAIN_PATH,
  isProfileBarPopKind,
  type ProfileBarPopKind,
} from "@antidetect/contracts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { BarMenu } from "./BarMenu.tsx";
import { openEnginePath, type OpenEnginePath } from "./enginePop.ts";
import { HoverCard } from "./HoverCard.tsx";
import { LaunchMenu } from "./LaunchMenu.tsx";
import { useProfileBarData, type ProfileBarData } from "./useProfileBarData.ts";
import "./profileBar.css";

export interface PopQuery {
  kind: ProfileBarPopKind;
  // The profile of a hover card.
  tab: string | null;
}

export function readPopQuery(search: string): PopQuery {
  const query = new URLSearchParams(search);
  const kind = query.get("kind");
  if (!isProfileBarPopKind(kind)) throw new Error(`The pop page needs kind launch, menu or card, not ${String(kind)}.`);
  return { kind, tab: query.get("tab") };
}

export interface ProfileBarPopProps extends PopQuery {
  // Sends a request path to the engine. Tests pass a spy.
  openEngine?: OpenEnginePath;
}

type Choose = (write: () => Promise<unknown>) => void;

export function ProfileBarPop({ kind, tab, openEngine = openEnginePath }: ProfileBarPopProps) {
  const client = useCoreClient();
  const data = useProfileBarData(client);
  const [failure, setFailure] = useState<string | null>(null);
  const opener = useRef(openEngine);
  opener.current = openEngine;
  const close = useCallback(() => opener.current(ENGINE_POP_CLOSE_PATH), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  const choose: Choose = (write) => {
    setFailure(null);
    write().then(close, (caught: unknown) => setFailure(caught instanceof Error ? caught.message : String(caught)));
  };
  const showMain = () => {
    opener.current(ENGINE_SHOW_MAIN_PATH);
    close();
  };

  return (
    <div className="pbar-pop-root">
      {popBody(kind, tab, data, choose, showMain, client)}
      {failure === null ? null : (
        <p className="pbar-pop-failure" role="alert">
          {failure}
        </p>
      )}
    </div>
  );
}

function popBody(
  kind: ProfileBarPopKind,
  tab: string | null,
  data: ProfileBarData,
  choose: Choose,
  showMain: () => void,
  client: ReturnType<typeof useCoreClient>,
): ReactNode {
  const bar = data.bar;
  if (kind === "launch") {
    return <LaunchMenu profiles={data.allProfiles} onLaunch={(id) => choose(() => client.launchProfile(id))} />;
  }
  if (bar === null) return null;
  if (kind === "menu") {
    return (
      <BarMenu
        hiddenIds={bar.hiddenIds}
        syncIds={bar.syncIds}
        needsEngine={bar.needsEngine}
        dock={bar.dock}
        profiles={data.profiles}
        onOpenHome={showMain}
        onStopAll={() => choose(() => client.stopAll())}
        onSeparateWindows={() => choose(() => client.updateSettings({ windowMode: "separate" }))}
        onDock={(side) => choose(() => client.updateSettings({ profileBarDock: side }))}
      />
    );
  }
  const profile = tab === null ? undefined : data.profiles.get(tab);
  if (profile === undefined) return null;
  return <HoverCard profile={profile} position={bar.tabs.findIndex((item) => item.id === profile.id) + 1} />;
}
