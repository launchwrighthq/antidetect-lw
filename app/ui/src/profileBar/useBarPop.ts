// The one way the bar page opens and closes its engine bubble: the launch menu, the bar menu and
// the hover card. The page sends the box of the pressed element. The engine picks the side from
// the dock and the place of that box in the bar, so a pop near a far end opens back over the
// window on every dock side.

import { useMemo, useRef } from "react";
import { ENGINE_POP_CLOSE_PATH, type ProfileBarPopKind } from "@antidetect/contracts";
import { anchorOf } from "./barGeometry.ts";
import { popPath, type OpenEnginePath } from "./enginePop.ts";

export interface BarPop {
  // host is the profile of the window. tab names the profile of a hover card.
  open(kind: ProfileBarPopKind, element: Element, host: string, tab?: string): void;
  close(): void;
}

export function useBarPop(openEngine: OpenEnginePath): BarPop {
  const opener = useRef(openEngine);
  opener.current = openEngine;
  return useMemo<BarPop>(
    () => ({
      open: (kind, element, host, tab) => opener.current(popPath(kind, host, anchorOf(element), tab)),
      close: () => opener.current(ENGINE_POP_CLOSE_PATH),
    }),
    [],
  );
}
