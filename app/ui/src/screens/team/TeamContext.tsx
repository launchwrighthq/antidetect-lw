// The team state of this core (team-sharing spec 2.3) for every screen. The provider reads
// GET /api/team at mount and every 10 s, the core's own poll interval. A tree with no provider
// sees the state off, so a screen renders as today outside a team.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { TEAM_POLL_SECONDS } from "@antidetect/contracts";
import { CoreApiError } from "../../api/client.ts";
import type { TeamStatusView } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";

export const TEAM_OFF: TeamStatusView = {
  state: "off",
  serverUrl: null,
  user: null,
  role: null,
  machine: null,
  lastContactAt: null,
};

export interface TeamContextValue {
  status: TeamStatusView;
  // The message of the last failed read; the last good status stays.
  error: string | null;
  reload(): void;
  // A write that answers the new status, such as a sign-in, sets it at once.
  setStatus(status: TeamStatusView): void;
}

const TeamContext = createContext<TeamContextValue>({
  status: TEAM_OFF,
  error: null,
  reload: () => undefined,
  setStatus: () => undefined,
});

export function TeamProvider({ children }: { children: ReactNode }) {
  const client = useCoreClient();
  const [status, setStatus] = useState<TeamStatusView>(TEAM_OFF);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    function read() {
      client
        .getTeamStatus()
        .then((next) => {
          if (!active) return;
          setStatus(next);
          setError(null);
        })
        .catch((caught: unknown) => {
          if (!active) return;
          // A core without the team routes answers 404: it has no team.
          if (caught instanceof CoreApiError && caught.status === 404) setStatus(TEAM_OFF);
          else setError(caught instanceof Error ? caught.message : String(caught));
        });
    }
    read();
    const timer = setInterval(read, TEAM_POLL_SECONDS * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, nonce]);

  const value = useMemo(() => ({ status, error, reload, setStatus }), [status, error, reload]);
  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>;
}

export function useTeam(): TeamContextValue {
  return useContext(TeamContext);
}

export function inTeam(status: TeamStatusView): boolean {
  return status.state !== "off";
}
