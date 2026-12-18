// The tray of the desktop shell lists the running profiles (app spec 2.4, R22). A click shows the
// window and sends this DOM event with the profile id (app/shell/src-tauri/src/tray.rs).

import { useEffect, useRef } from "react";

export const SHELL_OPEN_PROFILE_EVENT = "antidetect-shell-open-profile";

export function useShellOpenProfile(open: (profileId: string) => void): void {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    function onOpen(event: Event) {
      const id: unknown = (event as CustomEvent<{ id?: unknown } | null>).detail?.id;
      if (typeof id !== "string") {
        console.error(`${SHELL_OPEN_PROFILE_EVENT} carries no profile id: ${JSON.stringify((event as CustomEvent).detail)}`);
        return;
      }
      latest.current(id);
    }
    window.addEventListener(SHELL_OPEN_PROFILE_EVENT, onOpen);
    return () => window.removeEventListener(SHELL_OPEN_PROFILE_EVENT, onOpen);
  }, []);
}
