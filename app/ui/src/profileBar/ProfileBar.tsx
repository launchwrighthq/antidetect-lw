// The bar page in the view that each member engine adds to its browser window in One window mode
// (one-window-in-engine 2.2, D1). It fills the view: 40 px high at the bottom or the top, 200 px
// wide at the left or the right. `host` names the profile whose window shows the bar, and the bar
// draws that tab as active. A menu or the hover card opens in an engine bubble (2.8, D8).

import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_PROFILE_BAR_DOCK, ENGINE_POP_CLOSE_PATH, ENGINE_SHOW_MAIN_PATH } from "@antidetect/contracts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import appIcon from "../brand/app-icon.png";
import { anchorOf, isVerticalDock } from "./barGeometry.ts";
import { BarEnd } from "./BarEnd.tsx";
import { BarNotices } from "./BarNotices.tsx";
import { openEnginePath, popPath, type OpenEnginePath } from "./enginePop.ts";
import { TabStrip } from "./TabStrip.tsx";
import { useBarActions } from "./useBarActions.ts";
import { useBarKeys } from "./useBarKeys.ts";
import { useHoverCard } from "./useHoverCard.ts";
import { useProfileBarData } from "./useProfileBarData.ts";
import "./profileBar.css";

export interface ProfileBarProps {
  // The profile whose window shows the bar, from the query of the bar URL.
  host?: string | null;
  // Sends a request path to the engine. Tests pass a spy.
  openEngine?: OpenEnginePath;
}

export function ProfileBar({ host = null, openEngine = openEnginePath }: ProfileBarProps) {
  const client = useCoreClient();
  const data = useProfileBarData(client);
  const [failure, setFailure] = useState<string | null>(null);
  const report = useCallback((caught: unknown) => {
    setFailure(caught instanceof Error ? caught.message : String(caught));
  }, []);
  const bar = data.bar;
  const dock = bar?.dock ?? DEFAULT_PROFILE_BAR_DOCK;
  const activeId = host ?? bar?.activeId ?? null;
  const actions = useBarActions(client, bar, activeId, data.setBar, report);
  const launchButton = useRef<HTMLButtonElement>(null);
  const opener = useRef(openEngine);
  opener.current = openEngine;
  // True from the open of a menu bubble to the next press or focus in the bar view, which comes
  // after the bubble closes. A hover card in that time would take the place of the menu.
  const menuOpen = useRef(false);
  const hover = useHoverCard(
    (id, element) => {
      if (menuOpen.current) return false;
      opener.current(popPath("card", activeId ?? id, anchorOf(element), id));
      return true;
    },
    () => opener.current(ENGINE_POP_CLOSE_PATH),
  );
  useBarKeys(actions.key);
  useEffect(() => {
    const reset = () => {
      menuOpen.current = false;
    };
    document.addEventListener("mousedown", reset, true);
    window.addEventListener("focus", reset);
    return () => {
      document.removeEventListener("mousedown", reset, true);
      window.removeEventListener("focus", reset);
    };
  }, []);

  const openMenu = (kind: "launch" | "menu", element: Element | null) => {
    if (element === null) return;
    hover.end();
    menuOpen.current = true;
    opener.current(popPath(kind, activeId ?? "", anchorOf(element)));
  };

  return (
    <div className="pbar-page" data-dock={dock}>
      <div className="pbar">
        <button
          type="button"
          className="pbar-home"
          aria-label="Open home"
          title="Open home"
          onClick={() => opener.current(ENGINE_SHOW_MAIN_PATH)}
        >
          <img src={appIcon} alt="" />
        </button>
        <TabStrip
          tabs={bar?.tabs ?? []}
          profiles={data.profiles}
          activeId={activeId}
          vertical={isVerticalDock(dock)}
          launchButton={launchButton}
          onLaunchMenu={() => openMenu("launch", launchButton.current)}
          onSelect={actions.select}
          onClose={actions.close}
          onMove={actions.move}
          onHoverStart={hover.start}
          onHoverEnd={hover.end}
        />
        <BarNotices
          notices={bar?.notices ?? []}
          failure={failure ?? (data.readError === null ? null : `Cannot read the bar state: ${data.readError}`)}
          onDismiss={actions.dismiss}
          onDismissFailure={() => setFailure(null)}
        />
        <BarEnd bar={bar} onMore={(anchor) => openMenu("menu", anchor)} />
      </div>
    </div>
  );
}
