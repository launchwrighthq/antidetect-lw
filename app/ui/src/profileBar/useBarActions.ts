// The writes of the bar page (one-window-in-engine 2.4, 2.12). A write that answers the bar state
// shows it at once. A failed write goes to `report`, which shows it in the bar. The engine reports
// each press in the bar view with its activation token, so the page asks for no token.

import { useCallback, useRef } from "react";
import type { ProfileBarNotice, ProfileBarState, ProfileBarTab } from "@antidetect/contracts";
import type { CoreClient } from "../api/client.ts";
import type { BarKey } from "./useBarKeys.ts";

export interface BarActions {
  // A click on a tab: relaunch a stopped profile, else switch to a tab that is not active.
  select(tab: ProfileBarTab): void;
  // The cross: remove a stopped tab, else stop the profile.
  close(tab: ProfileBarTab): void;
  // A drop of a dragged tab at a 0-based place. Settles when the bar shows the answer or the failure.
  move(tab: ProfileBarTab, index: number): Promise<void>;
  dismiss(code: ProfileBarNotice): void;
  key(key: BarKey): void;
}

// activeId is the tab that the bar draws as active.
export function useBarActions(
  client: CoreClient,
  bar: ProfileBarState | null,
  activeId: string | null,
  setBar: (next: ProfileBarState) => void,
  report: (caught: unknown) => void,
): BarActions {
  const run = useCallback(
    (write: () => Promise<unknown>) => {
      write().catch(report);
    },
    [report],
  );
  const runBar = useCallback(
    (write: () => Promise<ProfileBarState>) => {
      write().then(setBar, report);
    },
    [setBar, report],
  );
  // Each read gives a new tabs array, so the key handler reads the latest one from a ref and stays
  // the same function across reads.
  const tabs = useRef(bar?.tabs);
  tabs.current = bar?.tabs;
  const key = useCallback(
    (pressed: BarKey) => {
      if (pressed.action !== "index") {
        runBar(() => client.stepProfileBar(pressed.action));
        return;
      }
      const tab = tabs.current?.[pressed.index - 1];
      if (tab === undefined) return;
      runBar(() => client.switchProfileBarTab(tab.id));
    },
    [client, runBar],
  );

  return {
    select: (tab) => {
      if (tab.state !== "stopped" && tab.id === activeId) return;
      if (tab.state === "stopped") run(() => client.launchProfile(tab.id));
      else runBar(() => client.switchProfileBarTab(tab.id));
    },
    close: (tab) => {
      if (tab.state === "stopped") runBar(() => client.removeProfileBarTab(tab.id));
      else run(() => client.stopProfile(tab.id));
    },
    move: (tab, index) => client.moveProfileBarTab(tab.id, index).then(setBar, report),
    dismiss: (code) => runBar(() => client.dismissProfileBarNotice(code)),
    key,
  };
}
